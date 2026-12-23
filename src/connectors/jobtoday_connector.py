"""Conector para Job Today (España) mediante extracción de datos Next.js (__NEXT_DATA__)."""

from datetime import datetime, timedelta
import json
import logging
import re
import unicodedata
from typing import List
import requests

from .base import BaseConnector, JobOffer

logger = logging.getLogger("lazyJobFinder.connectors.jobtoday")


def _slugify(text: str) -> str:
    norm = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", norm.lower()).strip("-")
    return slug


class JobTodayConnector(BaseConnector):
    """Extrae ofertas de empleo de jobtoday.com/es."""

    BASE_URL = "https://jobtoday.com/es"

    def __init__(self, enabled: bool = True):
        super().__init__(name="jobtoday", enabled=enabled)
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

        for term in search_terms:
            if len(offers) >= max_total:
                break
            slug = _slugify(term)
            if not slug:
                continue
            url = f"{self.BASE_URL}/trabajos-{slug}"

            try:
                resp = requests.get(url, headers=self.headers, timeout=15)
                if resp.status_code != 200:
                    logger.debug("JobToday retornó HTTP %d para '%s'", resp.status_code, term)
                    continue

                m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', resp.text, re.DOTALL)
                if not m:
                    continue

                nd = json.loads(m.group(1))
                sections = nd.get("props", {}).get("pageProps", {}).get("feed", {}).get("sections", [])
                for sec in sections:
                    for item in sec.get("items", []):
                        if len(offers) >= max_total:
                            break
                        payload = item.get("payload") or {}
                        title = str(payload.get("role") or "").strip()
                        if not title:
                            continue

                        key = str(payload.get("key") or "").strip()
                        job_url = str(payload.get("canonicalUrl") or "").strip()
                        if job_url.startswith("//"):
                            job_url = f"https:{job_url}"
                        elif job_url.startswith("/"):
                            job_url = f"https://jobtoday.com{job_url}"
                        elif job_url and not job_url.startswith(("http://", "https://")):
                            job_url = f"https://jobtoday.com/{job_url.lstrip('/')}"
                        if not job_url and key:
                            job_url = f"https://jobtoday.com/es/trabajo/{key}"
                        if not job_url or job_url in seen_urls:
                            continue
                        seen_urls.add(job_url)

                        company = str(payload.get("companyName") or "").strip() or "Empresa en Job Today"
                        desc = str(payload.get("description") or "").strip()
                        addr = payload.get("addressInfo") or {}
                        if isinstance(addr, dict):
                            location = addr.get("city") or addr.get("region") or addr.get("address") or "España"
                        else:
                            location = "España"

                        is_remote = any(w in (title + " " + desc).lower() for w in ("teletrabajo", "remoto", "remote"))
                        emp_type = str(payload.get("employmentType") or "").strip() or None

                        posted_sec = payload.get("postedSecondsAgo")
                        if isinstance(posted_sec, (int, float)) and posted_sec >= 0:
                            date_posted = (datetime.now() - timedelta(seconds=posted_sec)).strftime("%Y-%m-%d")
                        else:
                            date_posted = str(payload.get("updateDate") or "")[:10] or datetime.now().strftime("%Y-%m-%d")

                        offers.append(
                            JobOffer(
                                title=title,
                                company=company,
                                job_url=job_url,
                                source="jobtoday",
                                location=str(location),
                                is_remote=is_remote,
                                description=desc,
                                date_posted=date_posted,
                                contract_type=emp_type,
                            )
                        )
            except Exception as exc:
                logger.warning("Error consultando Job Today para '%s': %s", term, exc)

        logger.info("Job Today finalizó con %d ofertas.", len(offers))
        return offers
