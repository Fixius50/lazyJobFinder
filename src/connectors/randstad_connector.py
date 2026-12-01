"""Conector para Randstad España mediante sitemaps oficiales de ofertas y JSON-LD JobPosting."""

from datetime import datetime
import html
import json
import logging
import re
from typing import Any, Dict, List
import requests

from .base import BaseConnector, JobOffer

logger = logging.getLogger("lazyJobFinder.connectors.randstad")


def _clean_html(raw_html: str) -> str:
    if not raw_html:
        return ""
    text = re.sub(r"<[^>]+>", " ", raw_html)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


class RandstadConnector(BaseConnector):
    """Extrae ofertas de randstad.es a través de su sitemap de ofertas y metadatos JobPosting."""

    SITEMAP_INDEX_URL = "https://www.randstad.es/offers_sitemap.xml"

    def __init__(self, enabled: bool = True):
        super().__init__(name="randstad", enabled=enabled)
        self.headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "es-ES,es;q=0.9",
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
        seen_urls = set()
        max_total = max(1, int(limit_per_search or 15))

        # Palabras clave normalizadas de los términos de búsqueda para filtrar slugs del sitemap
        keywords = set()
        for t in search_terms:
            for w in re.findall(r"[a-zA-ZáéíóúñÁÉÍÓÚÑ0-9]+", t.lower()):
                if len(w) >= 3 and w not in ("para", "con", "del", "las", "los", "una"):
                    keywords.add(w)

        try:
            resp = requests.get(self.SITEMAP_INDEX_URL, headers=self.headers, timeout=15)
            if resp.status_code != 200:
                logger.warning("Randstad sitemap index retornó HTTP %d", resp.status_code)
                return []

            sub_sitemaps = re.findall(r"<loc>(.*?)</loc>", resp.text)
            candidate_urls: List[str] = []

            # Revisar los primeros sub-sitemaps (las ofertas activas más recientes)
            for sm_url in sub_sitemaps[:4]:
                try:
                    sm_resp = requests.get(sm_url.strip(), headers=self.headers, timeout=15)
                    if sm_resp.status_code != 200:
                        continue
                    urls = re.findall(r"<loc>(.*?)</loc>", sm_resp.text)
                    for u in urls:
                        u_clean = u.strip()
                        slug_part = u_clean.rstrip("/").split("/")[-1].lower()
                        if not keywords or any(kw in slug_part for kw in keywords):
                            if u_clean not in seen_urls:
                                seen_urls.add(u_clean)
                                candidate_urls.append(u_clean)
                                if len(candidate_urls) >= max_total * 2:
                                    break
                    if len(candidate_urls) >= max_total * 2:
                        break
                except Exception as sm_err:
                    logger.debug("Error leyendo sub-sitemap Randstad %s: %s", sm_url, sm_err)

            norm_locs = [l.strip().lower() for l in locations if l and l.strip()]
            is_broad_loc = not norm_locs or any(b in norm_locs for b in ("spain", "españa", "espana", "remoto", "remote"))

            for job_url in candidate_urls:
                if len(offers) >= max_total:
                    break
                try:
                    jr = requests.get(job_url, headers=self.headers, timeout=10)
                    if jr.status_code != 200:
                        continue

                    ld_blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', jr.text, re.DOTALL)
                    jp_data: Dict[str, Any] = {}
                    for block in ld_blocks:
                        if "JobPosting" in block:
                            try:
                                parsed = json.loads(block)
                                if isinstance(parsed, dict) and parsed.get("@type") == "JobPosting":
                                    jp_data = parsed
                                    break
                            except Exception:
                                continue

                    if not jp_data:
                        continue

                    title = str(jp_data.get("title") or "").strip()
                    if not title:
                        continue

                    org = jp_data.get("hiringOrganization") or {}
                    company = org.get("name", "Randstad") if isinstance(org, dict) else "Randstad"

                    loc_obj = jp_data.get("jobLocation") or {}
                    if isinstance(loc_obj, list) and loc_obj:
                        loc_obj = loc_obj[0]
                    addr = loc_obj.get("address", {}) if isinstance(loc_obj, dict) else {}
                    locality = addr.get("addressLocality") or addr.get("addressRegion") or "España"

                    if not is_broad_loc:
                        if not any(nl in str(locality).lower() for nl in norm_locs):
                            continue

                    desc = _clean_html(str(jp_data.get("description") or ""))
                    is_remote = (
                        str(jp_data.get("jobLocationType") or "").upper() == "TELECOMMUTE"
                        or "teletrabajo" in desc.lower()
                        or "remoto" in title.lower()
                    )

                    sal_min, sal_max = None, None
                    base_sal = jp_data.get("baseSalary") or {}
                    if isinstance(base_sal, dict):
                        val = base_sal.get("value") or {}
                        if isinstance(val, dict):
                            sal_min = val.get("minValue") or val.get("value")
                            sal_max = val.get("maxValue")

                    date_posted = str(jp_data.get("datePosted") or "")[:10] or datetime.now().strftime("%Y-%m-%d")
                    emp_type = str(jp_data.get("employmentType") or "").strip() or None

                    offers.append(
                        JobOffer(
                            title=title,
                            company=company,
                            job_url=job_url,
                            source="randstad",
                            location=str(locality),
                            is_remote=is_remote,
                            description=desc,
                            salary_min=float(sal_min) if sal_min else None,
                            salary_max=float(sal_max) if sal_max else None,
                            date_posted=date_posted,
                            contract_type=emp_type,
                        )
                    )
                except Exception as job_err:
                    logger.debug("Error procesando oferta Randstad %s: %s", job_url, job_err)

        except Exception as exc:
            logger.error("Error en conector Randstad: %s", exc)

        logger.info("Randstad finalizó con %d ofertas.", len(offers))
        return offers
