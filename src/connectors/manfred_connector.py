"""Conector para Manfred (ofertas tech) mediante su API pública oficial y alertas de canal."""

from datetime import datetime
import logging
import re
from typing import Any, Dict, List
import requests

from .base import BaseConnector, JobOffer

logger = logging.getLogger("lazyJobFinder.connectors.manfred")


def _extract_manfred_description(detail: Dict[str, Any]) -> str:
    """Compone una descripción legible a partir de los bloques estructurados de Manfred."""
    parts: List[str] = []
    for key in ("overview", "summary", "description", "responsibilities", "requirements", "mustHave", "niceToHave"):
        val = detail.get(key)
        if isinstance(val, str) and val.strip():
            parts.append(val.strip())
        elif isinstance(val, list):
            items = [str(x).strip() for x in val if x]
            if items:
                parts.append(" ".join(items))

    highlights = detail.get("highlights")
    if isinstance(highlights, list) and highlights:
        parts.append("Puntos clave: " + ", ".join(str(h) for h in highlights if h))

    stack = detail.get("stack") or detail.get("technologies")
    if isinstance(stack, list) and stack:
        tech_names = [s.get("name", str(s)) if isinstance(s, dict) else str(s) for s in stack]
        parts.append("Stack tecnológico: " + ", ".join(tech_names))

    text = "\n\n".join(parts)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", text).strip()


class ManfredConnector(BaseConnector):
    """Extrae ofertas tecnológicas de Manfred (getmanfred.com)."""

    API_URL = "https://www.getmanfred.com/api/v2/public/offers?lang=ES"

    def __init__(self, enabled: bool = True):
        super().__init__(name="manfred", enabled=enabled)
        self.headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            ),
            "Accept": "application/json",
        }

    def search(
        self,
        search_terms: List[str],
        locations: List[str],
        hours_old: int = 48,
        limit_per_search: int = 15,
    ) -> List[JobOffer]:
        if not self.enabled:
            return []

        offers: List[JobOffer] = []
        max_total = max(1, int(limit_per_search or 15))

        keywords = set()
        for t in search_terms:
            for w in re.findall(r"[a-zA-ZáéíóúñÁÉÍÓÚÑ0-9]+", t.lower()):
                if len(w) >= 3 and w not in ("para", "con", "del", "las", "los", "una"):
                    keywords.add(w)

        try:
            resp = requests.get(self.API_URL, headers=self.headers, timeout=15)
            if resp.status_code != 200:
                logger.warning("Manfred API retornó HTTP %d", resp.status_code)
                return []

            raw_offers = resp.json()
            if not isinstance(raw_offers, list):
                return []

            for item in raw_offers:
                if len(offers) >= max_total:
                    break
                if item.get("status") not in (None, "ACTIVE"):
                    continue

                offer_id = item.get("id")
                position = str(item.get("position") or "").strip()
                slug = str(item.get("slug") or "").strip()
                if not offer_id or not position:
                    continue

                highlights_text = " ".join(str(h) for h in (item.get("highlights") or []))
                search_blob = f"{position} {highlights_text}".lower()

                # Si hay palabras clave, priorizar o filtrar coincidencias (Manfred suele tener ~20-30 ofertas activas)
                if keywords and not any(kw in search_blob for kw in keywords):
                    continue

                comp_obj = item.get("company") or {}
                company = comp_obj.get("name", "Empresa Tech (Manfred)") if isinstance(comp_obj, dict) else "Empresa Tech"

                locs = item.get("locations") or []
                location = ", ".join(str(l) for l in locs if l) if isinstance(locs, list) and locs else "España"
                remote_pct = item.get("remotePercentage") or 0
                is_remote = bool(remote_pct >= 50 or "remoto" in location.lower())
                modality = "Remoto" if remote_pct == 100 else ("Híbrido" if remote_pct > 0 else "Presencial")

                sal_from = item.get("salaryFrom")
                sal_to = item.get("salaryTo")
                updated_at = str(item.get("updatedAt") or "")[:10] or datetime.now().strftime("%Y-%m-%d")

                job_url = f"https://www.getmanfred.com/ofertas-empleo/{offer_id}/{slug}" if slug else f"https://www.getmanfred.com/ofertas-empleo/{offer_id}"

                # Obtener descripción detallada del endpoint individual
                description = highlights_text
                try:
                    det_resp = requests.get(
                        f"https://www.getmanfred.com/api/v2/public/offers/{offer_id}?lang=ES",
                        headers=self.headers,
                        timeout=10,
                    )
                    if det_resp.status_code == 200:
                        extracted = _extract_manfred_description(det_resp.json())
                        if extracted:
                            description = extracted
                except Exception as det_err:
                    logger.debug("No se pudo obtener detalle Manfred %s: %s", offer_id, det_err)

                offers.append(
                    JobOffer(
                        title=position,
                        company=company,
                        job_url=job_url,
                        source="manfred",
                        location=location,
                        is_remote=is_remote,
                        modality=modality,
                        description=description,
                        salary_min=float(sal_from) if sal_from else None,
                        salary_max=float(sal_to) if sal_to else None,
                        salary_currency=str(item.get("currency") or "EUR"),
                        date_posted=updated_at,
                    )
                )

        except Exception as exc:
            logger.error("Error en conector Manfred: %s", exc)

        logger.info("Manfred finalizó con %d ofertas.", len(offers))
        return offers
