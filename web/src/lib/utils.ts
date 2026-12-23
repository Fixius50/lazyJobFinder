import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return "n/a";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleString("es-ES", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dateStr;
  }
}

const SOURCE_BASE_URLS: Record<string, string> = {
  jobtoday: "https://jobtoday.com",
  tecnoempleo: "https://www.tecnoempleo.com",
  tecnoempleo_rss: "https://www.tecnoempleo.com",
  infojobs: "https://www.infojobs.net",
  infojobs_api: "https://www.infojobs.net",
  randstad: "https://www.randstad.es",
  manfred: "https://www.getmanfred.com",
  eures: "https://eures.europa.eu",
  linkedin: "https://www.linkedin.com",
  indeed: "https://es.indeed.com",
  glassdoor: "https://www.glassdoor.com",
};

export function resolveExternalJobUrl(url?: string | null, source?: string | null): string {
  if (!url) return "#";
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  const srcKey = (source || "").trim().toLowerCase();
  const base =
    SOURCE_BASE_URLS[srcKey] ||
    (trimmed.startsWith("/es/trabajo/") ? "https://jobtoday.com" : "");
  if (trimmed.startsWith("/")) {
    return base ? `${base}${trimmed}` : trimmed;
  }
  if (trimmed.split("/")[0].includes(".")) {
    return `https://${trimmed}`;
  }
  return base ? `${base}/${trimmed}` : trimmed;
}
