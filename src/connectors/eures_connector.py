"""Conector para EURES y Europass mediante la API REST pública europea."""

from datetime import datetime
import html
import logging
import re
from typing import Any, Dict, List
import requests

from .base import BaseConnector, JobOffer

logger = logging.getLogger("lazyJobFinder.connectors.eures")


def _clean_html(raw_html: str) -> str:
    if not raw_html:
        return ""
    text = re.sub(r"<[^>]+>", " ", raw_html)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


class EuresConnector(BaseConnector):
    """
    Consulta las vacantes oficiales de la red europea EURES (que también alimenta
    el buscador de empleo de Europass).
    """

    SEARCH_URL = "https://europa.eu/eures/api/jv-searchengine/public/jv-search/search"

    def __init__(self, enabled: bool = True):
        super().__init__(name="eures", enabled=enabled)
        self.headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            ),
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
        seen_ids = set()
        max_total = max(1, int(limit_per_search or 15))

        # Determinar códigos de país NUTS si aplica España o Europa abierta
        loc_lower = " ".join(locations).lower()
        if any(k in loc_lower for k in ("europa", "europe", "eu", "alemania", "francia", "germany", "france")):
            location_codes: List[str] = []
        else:
            location_codes = ["es"]

        for term in search_terms:
            if len(offers) >= max_total:
                break
            try:
                remaining = max_total - len(offers)
                payload: Dict[str, Any] = {
                    "resultsPerPage": min(max(5, remaining), 50),
                    "page": 1,
                    "sortSearch": "MOST_RECENT",
                    "keywords": [{"keyword": term, "specificSearchCode": "EVERYWHERE"}],
                    "occupationUris": [],
                    "skillUris": [],
                    "locationCodes": location_codes,
                    "requestLanguage": "es",
                }
                resp = requests.post(self.SEARCH_URL, json=payload, headers=self.headers, timeout=15)
                if resp.status_code != 200:
                    logger.warning("EURES API retornó HTTP %d para '%s'", resp.status_code, term)
                    continue

                data = resp.json()
                jvs = data.get("jvs") or []
                for jv in jvs:
                    if len(offers) >= max_total:
                        break
                    jv_id = str(jv.get("id") or "").strip()
                    if not jv_id or jv_id in seen_ids:
                        continue
                    seen_ids.add(jv_id)

                    title = str(jv.get("title") or "").strip()
                    if not title:
                        continue

                    employer = jv.get("employer") or {}
                    company = employer.get("name", "Empresa Europea (EURES)") if isinstance(employer, dict) else "Empresa Europea (EURES)"

                    loc_map = jv.get("locationMap") or {}
                    loc_parts = []
                    if isinstance(loc_map, dict):
                        for country_code, cities in loc_map.items():
                            if isinstance(cities, list) and cities:
                                loc_parts.extend([str(c) for c in cities[:2]])
                            else:
                                loc_parts.append(str(country_code).upper())
                    location = ", ".join(loc_parts) if loc_parts else "España / Europa"

                    desc = _clean_html(str(jv.get("description") or ""))
                    is_remote = any(w in (title + " " + desc).lower() for w in ("teletrabajo", "remoto", "remote"))

                    creation_ts = jv.get("creationDate")
                    date_posted = datetime.now().strftime("%Y-%m-%d")
                    if isinstance(creation_ts, (int, float)) and creation_ts > 0:
                        date_posted = datetime.fromtimestamp(creation_ts / 1000.0).strftime("%Y-%m-%d")

                    job_url = f"https://eures.europa.eu/jobseeker/jv-detail/{jv_id}"

                    offers.append(
                        JobOffer(
                            title=title,
                            company=company,
                            job_url=job_url,
                            source="eures",
                            location=location,
                            is_remote=is_remote,
                            description=desc,
                            date_posted=date_posted,
                        )
                    )
            except Exception as exc:
                logger.warning("Error consultando EURES/Europass para '%s': %s", term, exc)

        logger.info("EURES/Europass finalizó con %d ofertas.", len(offers))
        return offers
