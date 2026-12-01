"use client";

import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  Briefcase,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  FileCheck,
  Filter,
  Sparkles,
  AlertTriangle,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { toast } from "sonner";
import { CvManager } from "@/components/features/cv/cv-manager";
import { JobCard } from "@/components/features/jobs/job-card";
import { getJobModality } from "@/components/features/jobs/job-badges";
import { JobFilters, EXPERIENCE_STEPS, SALARY_STEPS } from "@/components/features/jobs/job-filters";
import { JobDetailDialog } from "@/components/features/jobs/job-detail-dialog";
import { PurgeHistoryButton } from "@/components/features/maintenance/purge-history-card";
import { JobListItem, JobDetail, PaginatedJobsResponse, FilterFacetsResponse, api, hasValidCv } from "@/lib/api";

interface FilterState {
  searchTerm: string;
  exclusionTerm: string;
  selectedSource: string;
  selectedStatus: string;
  minScore: number;
  timeRange: string;
  locationName: string;
  isAllLocations: boolean;
  selectedModalities: string[];
  selectedCategories: string[];
  selectedEducations: string[];
  minExperienceStep: number;
  minSalaryStep: number;
  selectedSchedules: string[];
  selectedContractTypes: string[];
}

const INITIAL_FILTERS: FilterState = {
  searchTerm: "",
  exclusionTerm: "",
  selectedSource: "",
  selectedStatus: "",
  minScore: 0,
  timeRange: "all",
  locationName: "",
  isAllLocations: true,
  selectedModalities: [],
  selectedCategories: [],
  selectedEducations: [],
  minExperienceStep: 0,
  minSalaryStep: 0,
  selectedSchedules: [],
  selectedContractTypes: [],
};

/**
 * Filtra una vacante de empleo en memoria del navegador de forma instantánea
 * sin realizar llamadas redundantes a la API de FastAPI.
 */
function filterJobLocally(
  job: JobListItem,
  filters: FilterState,
  viewTab: "active" | "discarded" = "active"
): boolean {
  // 0. Pestaña de visualización: Activas vs Descartadas
  if (viewTab === "active") {
    if (job.status === "discarded") return false;
  } else if (viewTab === "discarded") {
    if (job.status !== "discarded") return false;
  }

  // 1. Puntuación mínima de afinidad IA
  if (filters.minScore > 0 && (job.score ?? 0) < filters.minScore) {
    return false;
  }

  // 2. Estado de postulación
  if (filters.selectedStatus && filters.selectedStatus.trim()) {
    if (job.status !== filters.selectedStatus) return false;
  }

  // 3. Portal / Fuente
  if (filters.selectedSource && filters.selectedSource.trim()) {
    const src = filters.selectedSource.toLowerCase().trim();
    const jobSrc = (job.source || "").toLowerCase().trim();
    if (src === "jobspy") {
      if (!["indeed", "linkedin", "glassdoor", "google", "jobspy"].includes(jobSrc)) return false;
    } else if (src === "infojobs" || src === "infojobs_api") {
      if (!jobSrc.includes("infojobs")) return false;
    } else if (src === "tecnoempleo" || src === "tecnoempleo_rss") {
      if (!jobSrc.includes("tecnoempleo")) return false;
    } else {
      if (jobSrc !== src) return false;
    }
  }

  const title = (job.title || "").toLowerCase();
  const company = (job.company || "").toLowerCase();
  const location = (job.location || "").toLowerCase();
  const description = (job.description || "").toLowerCase();
  const fullSearchText = `${title} ${company} ${location} ${description}`;

  // 4. Términos de búsqueda (comas = coincidencia con al menos una frase)
  if (filters.searchTerm && filters.searchTerm.trim()) {
    const rawTerms = filters.searchTerm
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (rawTerms.length > 0) {
      const matchesAny = rawTerms.some((term) => {
        const words = term.split(/\s+/).filter(Boolean);
        return words.every((w) => fullSearchText.includes(w));
      });
      if (!matchesAny) return false;
    }
  }

  // 5. Términos de exclusión (comas = descarta si contiene cualquiera de las palabras)
  if (filters.exclusionTerm && filters.exclusionTerm.trim()) {
    const exclusions = filters.exclusionTerm
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const excludeScope = `${title} ${description}`;
    for (const exc of exclusions) {
      if (excludeScope.includes(exc)) {
        return false;
      }
    }
  }

  // 6. Ubicación y teletrabajo
  if (!filters.isAllLocations && filters.locationName && filters.locationName.trim()) {
    const loc = filters.locationName.trim().toLowerCase();
    if (loc !== "all" && loc !== "todas" && loc !== "cualquiera" && loc !== "mi ubicación") {
      const isRemote = job.is_remote === 1 || location.includes("remot") || location.includes("teletrabaj");
      if (!isRemote && !location.includes(loc)) {
        return false;
      }
    }
  }

  // 7. Modalidades (Checkboxes)
  if (filters.selectedModalities && filters.selectedModalities.length > 0) {
    const jobMod = getJobModality(job);
    const matchesMod = filters.selectedModalities.some((mod) => {
      const m = mod.toLowerCase();
      if ((m === "teletrabajo" || m === "remoto") && jobMod === "Remoto") return true;
      if ((m === "hibrido" || m === "híbrido") && jobMod === "Híbrido") return true;
      if (m === "presencial" && jobMod === "Presencial") return true;
      return false;
    });
    if (!matchesMod) return false;
  }

  // 8. Categorías / Competencias
  if (filters.selectedCategories && filters.selectedCategories.length > 0) {
    const skillsText = Array.isArray(job.matched_skills)
      ? job.matched_skills.join(" ").toLowerCase()
      : typeof job.matched_skills === "string"
      ? job.matched_skills.toLowerCase()
      : "";
    const catScope = `${title} ${description} ${skillsText}`;
    const matchesCat = filters.selectedCategories.some((cat) => {
      const c = cat.toLowerCase().trim();
      return c && catScope.includes(c);
    });
    if (!matchesCat) return false;
  }

  // 9. Formación mínima
  if (filters.selectedEducations && filters.selectedEducations.length > 0) {
    const eduScope = `${job.education_level || ""} ${description}`.toLowerCase();
    const matchesEdu = filters.selectedEducations.some((edu) => {
      const e = edu.toLowerCase().trim();
      return e && eduScope.includes(e);
    });
    if (!matchesEdu) return false;
  }

  // 10. Experiencia
  if (filters.minExperienceStep > 0) {
    const step = filters.minExperienceStep;
    const expScope = `${title} ${description}`;
    if (step === 1) {
      if (!/junior|jr|pr[áa]cticas|beca|sin experiencia|reci[eé]n titulado|0-1 a[ñn]o/i.test(expScope)) return false;
    } else if (step === 2) {
      if (!/1\+?\s*a[ñn]o|al menos 1 a[ñn]o|m[íi]nimo 1 a[ñn]o/i.test(expScope)) return false;
    } else if (step === 3) {
      if (!/2\+?\s*a[ñn]o|al menos 2 a[ñn]o|m[íi]nimo 2 a[ñn]o/i.test(expScope)) return false;
    } else if (step === 4) {
      if (!/3\+?\s*a[ñn]o|al menos 3 a[ñn]o|m[íi]nimo 3 a[ñn]o/i.test(expScope)) return false;
    } else if (step >= 5) {
      if (!/5\+?\s*a[ñn]o|al menos 5 a[ñn]o|senior|lead/i.test(expScope)) return false;
    }
  }

  // 11. Salario mínimo (anualizando sueldos mensuales u horarios reales)
  if (filters.minSalaryStep > 0) {
    const minVal = SALARY_STEPS[filters.minSalaryStep]?.value || 0;
    if (minVal > 0) {
      const toAnnual = (val?: number | null) => {
        if (!val || val <= 0) return 0;
        if (val <= 100) return val * 1800; // Tarifa horaria
        if (val < 6000) return val * 12;   // Salario mensual
        return val;                        // Salario anual
      };
      const maxSal = toAnnual(job.salary_max);
      const minSal = toAnnual(job.salary_min);
      if (maxSal < minVal && minSal < minVal) {
        return false;
      }
    }
  }

  // 12. Jornada laboral
  if (filters.selectedSchedules && filters.selectedSchedules.length > 0) {
    const schedScope = `${job.schedule || ""} ${description}`.toLowerCase();
    const matchesSched = filters.selectedSchedules.some((sc) => {
      const s = sc.toLowerCase().trim();
      return s && schedScope.includes(s);
    });
    if (!matchesSched) return false;
  }

  // 13. Tipo de contrato
  if (filters.selectedContractTypes && filters.selectedContractTypes.length > 0) {
    const contractScope = `${job.contract_type || ""} ${description}`.toLowerCase();
    const matchesContract = filters.selectedContractTypes.some((ct) => {
      const c = ct.toLowerCase().trim();
      return c && contractScope.includes(c);
    });
    if (!matchesContract) return false;
  }

  // 14. Antigüedad
  if (filters.timeRange && filters.timeRange !== "all") {
    const dateStr = job.date_posted || job.created_at;
    if (dateStr) {
      const postedTime = new Date(dateStr).getTime();
      const now = Date.now();
      if (!isNaN(postedTime)) {
        const diffHours = (now - postedTime) / (1000 * 60 * 60);
        if (filters.timeRange === "24h" && diffHours > 24) return false;
        if (filters.timeRange === "7d" && diffHours > 24 * 7) return false;
        if (filters.timeRange === "30d" && diffHours > 24 * 30) return false;
      }
    }
  }

  return true;
}

export function ApplicationsView() {
  const [rawJobs, setRawJobs] = useState<JobListItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [showCvPanel, setShowCvPanel] = useState<boolean>(true);
  const [facets, setFacets] = useState<FilterFacetsResponse | null>(null);

  // Pestaña de visualización: Activas vs Descartadas
  const [viewTab, setViewTab] = useState<"active" | "discarded">("active");

  const counts = useMemo(() => {
    let active = 0;
    let discarded = 0;
    for (const job of rawJobs) {
      if (job.status === "discarded") {
        discarded++;
      } else {
        active++;
      }
    }
    return { active, discarded };
  }, [rawJobs]);

  // Filtros unificados en un único estado atómico
  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const currentPageRef = useRef<number>(currentPage);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  const updateFilter = <K extends keyof FilterState>(key: K, value: FilterState[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setCurrentPage(1);
  };

  // Filtrado 100% reactivo en cliente sobre las ofertas traídas sin llamadas de red redundantes.
  // Ordenación cronológica natural por fecha de publicación/descubrimiento más reciente
  const filteredJobs = useMemo(() => {
    const list = rawJobs.filter((job) => filterJobLocally(job, filters, viewTab));
    return list.sort((a, b) => {
      const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
      const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
      return bTime - aTime;
    });
  }, [rawJobs, filters, viewTab]);

  const PAGE_SIZE = 20;
  const totalPages = Math.max(1, Math.ceil(filteredJobs.length / PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const paginatedItems = useMemo(() => {
    const startIndex = (safeCurrentPage - 1) * PAGE_SIZE;
    return filteredJobs.slice(startIndex, startIndex + PAGE_SIZE);
  }, [filteredJobs, safeCurrentPage]);

  // Modal de Detalle
  const [detailModalOpen, setDetailModalOpen] = useState<boolean>(false);
  const [selectedJobDetail, setSelectedJobDetail] = useState<JobDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);

  const [hasActiveCv, setHasActiveCv] = useState<boolean>(false);
  const [searching, setSearching] = useState<boolean>(false);
  const [evaluatingAny, setEvaluatingAny] = useState<boolean>(false);
  const [toggleLoading, setToggleLoading] = useState<boolean>(false);
  const userPausedRef = useRef<boolean>(false);
  const recentlyDiscardedRef = useRef<Map<number, number>>(new Map());
  const recentlyEvaluatingRef = useRef<Map<number, number>>(new Map());

  const loadFacets = async () => {
    try {
      const data = await api.getFilterFacets();
      setFacets(data);
    } catch (e) {
      console.warn("Fallo cargando facetas dinámicas:", e);
    }
  };

  const pollSearchStatus = async () => {
    try {
      const status = await api.getSearchStatus();
      if (status) {
        const running = Boolean(status.is_searching !== undefined ? status.is_searching : status.is_running);
        const evaluating = Boolean(status.is_evaluating);
        setEvaluatingAny(evaluating);
        if (userPausedRef.current) {
          if (!running) {
            userPausedRef.current = false;
            setSearching(false);
          }
          return running || evaluating;
        }
        setSearching(running);
        return running || evaluating;
      }
    } catch {
      // Ignorar fallos puntuales
    }
    return false;
  };

  const handleToggleSearch = async (enable: boolean) => {
    if (toggleLoading) return;
    setToggleLoading(true);
    try {
      if (!enable) {
        // Desactivar / Cancelar búsqueda en curso
        userPausedRef.current = true;
        setSearching(false);
        await api.stopSearch();
        toast.info("Búsqueda con IA en portales pausada.");
      } else {
        // Activar búsqueda
        userPausedRef.current = false;
        if (!hasActiveCv) {
          toast.warning("Debes tener un CV activo seleccionado para iniciar la búsqueda.");
          return;
        }
        await api.triggerSearch();
        setSearching(true);
        toast.success("Buscador con IA activado. Rastreando portales de empleo...");
        setTimeout(() => pollSearchStatus(), 800);
      }
    } catch (e: any) {
      toast.error(`Error con el buscador de IA: ${e.message || e}`);
    } finally {
      setToggleLoading(false);
    }
  };

  const fetchJobs = async (silent: boolean = false) => {
    if (!silent) {
      setLoading(true);
    }
    try {
      const res = await api.listJobs({
        page: 1,
        page_size: 500,
        sort_by: "created_at",
        sort_order: "desc",
      });

      const now = Date.now();
      // Limpiar registros descartados / evaluando con más de 30 segundos
      recentlyDiscardedRef.current.forEach((ts, id) => {
        if (now - ts > 30000) {
          recentlyDiscardedRef.current.delete(id);
        }
      });
      recentlyEvaluatingRef.current.forEach((ts, id) => {
        if (now - ts > 30000) {
          recentlyEvaluatingRef.current.delete(id);
        }
      });

      // Escudo anti-polling: conservar el estado "discarded" o "evaluating" localmente para evitar
      // que una respuesta desfasada o en vuelo sobrescriba la acción inmediata del usuario
      const mergedItems = (res.items || []).map((item) => {
        if (recentlyDiscardedRef.current.has(item.id)) {
          return { ...item, status: "discarded" };
        }
        if (recentlyEvaluatingRef.current.has(item.id) && item.status === "discovered") {
          return { ...item, status: "evaluating" };
        }
        if (item.status !== "discovered" && item.status !== "evaluating") {
          recentlyEvaluatingRef.current.delete(item.id);
        }
        return item;
      });

      setRawJobs(mergedItems);
      setApiError(null);
      if (res.has_cv !== undefined) {
        setHasActiveCv(res.has_cv);
      }
    } catch (err: any) {
      console.error("[ApplicationsView] Error obteniendo ofertas:", err);
      setApiError(err.message || "Error al conectar con la API local de lazyJobFinder.");
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  };

  const handlePageChange = (newPage: number) => {
    setCurrentPage(newPage);
  };

  // Carga inicial y sincronización desacoplada
  useEffect(() => {
    loadFacets();
    fetchJobs();
    api.getActiveCV()
      .then((cv) => setHasActiveCv(hasValidCv(cv)))
      .catch(() => setHasActiveCv(false));

    // Precarga de criterios y exclusiones almacenados en SQLite
    api.getSettings()
      .then((settings) => {
        if (settings?.busqueda) {
          const b = settings.busqueda;
          setFilters((prev) => ({
            ...prev,
            exclusionTerm: prev.exclusionTerm || (b.filtros_exclusion && b.filtros_exclusion.length > 0 ? b.filtros_exclusion.join(", ") : ""),
            searchTerm: prev.searchTerm || (b.terminos && b.terminos.length > 0 ? b.terminos.join(", ") : ""),
            locationName: prev.locationName || (b.ubicaciones && b.ubicaciones.length > 0 ? b.ubicaciones[0] : ""),
            isAllLocations: prev.locationName ? prev.isAllLocations : (!b.ubicaciones || b.ubicaciones.length === 0 || b.ubicaciones.includes("Spain")),
          }));
        }
      })
      .catch(() => {});

    pollSearchStatus();
    let wasSearching = false;
    let pollCount = 0;

    const interval = setInterval(async () => {
      pollCount += 1;
      const isRunning = await pollSearchStatus();
      if (isRunning) {
        wasSearching = true;
        fetchJobs(true);
      } else if (wasSearching) {
        wasSearching = false;
        setSearching(false);
        fetchJobs(false);
        loadFacets();
      } else if (pollCount % 4 === 0) {
        fetchJobs(true);
      }
    }, 2500);
    return () => clearInterval(interval);
  }, []);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCurrentPage(1);
    // Filtrado en memoria sin llamar al backend
  };

  const handleResetFilters = () => {
    setFilters(INITIAL_FILTERS);
    setCurrentPage(1);
  };

  const handleSaveCriteria = async () => {
    try {
      const terminos = filters.searchTerm.split(",").map((t) => t.trim()).filter(Boolean);
      const exclusiones = filters.exclusionTerm.split(",").map((e) => e.trim()).filter(Boolean);

      // Preservar la configuración actual de SQLite (antiguedad, límites)
      const currentSettings = await api.getSettings().catch(() => null);
      const antiguedad_horas = currentSettings?.busqueda?.antiguedad_horas ?? 48;
      const limite_por_fuente = currentSettings?.busqueda?.limite_por_fuente ?? 15;

      await api.updateSearchConfig({
        terminos: terminos,
        ubicaciones: !filters.isAllLocations && filters.locationName ? [filters.locationName] : ["Spain", "Remoto"],
        filtros_exclusion: exclusiones,
        antiguedad_horas,
        limite_por_fuente,
      });
      alert("Criterios de búsqueda y exclusiones guardados en la configuración de los conectores.");
    } catch (e: any) {
      alert(`Error al guardar criterios: ${e.message}`);
    }
  };

  const handleOpenDetail = async (jobId: number) => {
    setDetailLoading(true);
    setDetailModalOpen(true);
    try {
      const detail = await api.getJobDetail(jobId);
      setSelectedJobDetail(detail);
    } catch (err: any) {
      alert(`Error al cargar detalle: ${err.message}`);
      setDetailModalOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleUpdateStatus = async (jobId: number, newStatus: string) => {
    const prevJob = rawJobs.find((j) => j.id === jobId);
    const prevStatus = prevJob?.status || "evaluated";

    // 1. Mutación optimista inmediata: ocultar de activas o pasar a descartadas al instante
    if (newStatus === "discarded") {
      recentlyDiscardedRef.current.set(jobId, Date.now());
    } else {
      recentlyDiscardedRef.current.delete(jobId);
    }

    setRawJobs((prev) =>
      prev.map((j) => (j.id === jobId ? { ...j, status: newStatus } : j))
    );
    if (selectedJobDetail && selectedJobDetail.id === jobId) {
      setSelectedJobDetail({ ...selectedJobDetail, status: newStatus });
    }

    // 2. Persistir en la API y notificar al backend/runner
    try {
      await api.updateJobStatus(jobId, newStatus);

      if (newStatus === "discarded") {
        toast.info("Oferta descartada", {
          description: prevJob?.title ? `"${prevJob.title.slice(0, 36)}..."` : undefined,
          action: {
            label: "Deshacer",
            onClick: () => handleUpdateStatus(jobId, prevStatus),
          },
        });
      } else {
        toast.success("Oferta restaurada a activas");
      }
    } catch (err: any) {
      // Revertir mutación optimista si falla la llamada
      if (newStatus === "discarded") {
        recentlyDiscardedRef.current.delete(jobId);
      } else {
        recentlyDiscardedRef.current.set(jobId, Date.now());
      }
      setRawJobs((prev) =>
        prev.map((j) => (j.id === jobId ? { ...j, status: prevStatus } : j))
      );
      if (selectedJobDetail && selectedJobDetail.id === jobId) {
        setSelectedJobDetail({ ...selectedJobDetail, status: prevStatus });
      }
      toast.error(`Error al actualizar estado: ${err.message || err}`);
    }
  };

  const handleJobUpdated = (updatedJob: JobListItem) => {
    setRawJobs((prev) =>
      prev.map((j) => (j.id === updatedJob.id ? { ...j, ...updatedJob } : j))
    );
  };

  const handleEvaluateJob = async (jobId: number) => {
    const prevJob = rawJobs.find((j) => j.id === jobId);
    const prevStatus = prevJob?.status || "discovered";

    // Mutación optimista inmediata: desaparece el botón "Analizar" y pasa a "Analizando..."
    recentlyEvaluatingRef.current.set(jobId, Date.now());
    setEvaluatingAny(true);
    setRawJobs((prev) =>
      prev.map((j) => (j.id === jobId ? { ...j, status: "evaluating" } : j))
    );

    try {
      await api.evaluateJob(jobId);
      toast.info("Analizando oferta con IA...", {
        description: prevJob?.title ? `"${prevJob.title.slice(0, 40)}"` : undefined,
      });
    } catch (err: any) {
      recentlyEvaluatingRef.current.delete(jobId);
      setRawJobs((prev) =>
        prev.map((j) => (j.id === jobId ? { ...j, status: prevStatus } : j))
      );
      toast.error(`No se pudo analizar la oferta: ${err.message || err}`);
    }
  };

  const handleDeleteJob = async (jobId: number) => {
    try {
      await api.deleteJob(jobId);
      setRawJobs((prev) => prev.filter((j) => j.id !== jobId));
      if (selectedJobDetail && selectedJobDetail.id === jobId) {
        setDetailModalOpen(false);
      }
      toast.success("Oferta y evaluaciones eliminadas de SQLite (se reevaluará al encontrarse de nuevo).");
      loadFacets();
    } catch (err: any) {
      toast.error(`Error al eliminar oferta: ${err.message || err}`);
    }
  };

  const handleRefresh = async () => {
    try {
      setLoading(true);
      const cv = await api.getActiveCV().catch(() => null);
      setHasActiveCv(hasValidCv(cv));
      await pollSearchStatus();
      await loadFacets();
      await fetchJobs(false);
    } catch (e) {
      console.error("Error al actualizar candidaturas:", e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 w-full">
      {/* Encabezado fluido con Título + CV | Paginación y contador | Indicador IA | Acciones globales */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/50 w-full">
        {/* Título y Selector de CV */}
        <div className="flex flex-wrap items-center gap-3 w-auto">
          <div className="flex items-center gap-1.5 shrink-0 w-auto">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight">Candidaturas y Ofertas</h2>
            <InfoTooltip content="Registro consolidado en SQLite con puntuaciones de afinidad IA y documentos ATS generados." />
          </div>

          <div className="h-5 w-px bg-border/60 mx-1 hidden sm:block shrink-0" />

          {/* Bloque en una sola línea del CV Activo: Currículum Activo, ?, Desplegable, Ojo, Subir, Borrar */}
          <div className="flex items-center w-auto shrink-0">
            <CvManager
              onCvChanged={(activeInfo) => {
                setHasActiveCv(hasValidCv(activeInfo));
                loadFacets();
                fetchJobs();
              }}
            />
          </div>
        </div>

        {/* Info del footer de cantidad mostrándose de ofertas, selector Activas/Descartadas y paginación */}
        <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg border border-border/80 bg-card/80 backdrop-blur-xs text-xs shadow-xs text-muted-foreground whitespace-nowrap w-auto shrink-0">
          {/* Alternador Activas vs Descartadas */}
          <div className="flex items-center bg-muted/60 p-0.5 rounded-md border border-border/60 text-3xs font-medium">
            <button
              type="button"
              onClick={() => {
                setViewTab("active");
                setCurrentPage(1);
              }}
              className={`px-2 py-0.5 rounded transition-all flex items-center gap-1 ${
                viewTab === "active"
                  ? "bg-background text-foreground shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Mostrar ofertas activas"
            >
              <span>Activas</span>
              <span className="font-mono text-3xs px-1 rounded-full bg-primary/20 text-primary font-bold">
                {counts.active}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setViewTab("discarded");
                setCurrentPage(1);
              }}
              className={`px-2 py-0.5 rounded transition-all flex items-center gap-1 ${
                viewTab === "discarded"
                  ? "bg-background text-rose-400 shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Mostrar ofertas descartadas"
            >
              <span>Descartadas</span>
              <span className="font-mono text-3xs px-1 rounded-full bg-rose-500/20 text-rose-400 font-bold">
                {counts.discarded}
              </span>
            </button>
          </div>

          <div className="h-4 w-px bg-border/60 mx-0.5" />

          <div className="flex items-center gap-1 text-2xs text-muted-foreground">
            <span>
              <strong className="text-foreground font-semibold">{paginatedItems.length}</strong> de{" "}
              <strong className="text-foreground font-semibold">{filteredJobs.length}</strong>
            </span>
          </div>

          <div className="h-4 w-px bg-border/60 mx-0.5" />

          <div className="flex items-center gap-0.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => handlePageChange(Math.max(1, safeCurrentPage - 1))}
              disabled={safeCurrentPage <= 1 || loading}
              className="h-7 w-7 p-0 shrink-0"
              title="Página anterior"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="text-2xs font-mono font-medium px-1 text-foreground">
              {safeCurrentPage} / {Math.max(1, totalPages)}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handlePageChange(Math.min(totalPages, safeCurrentPage + 1))}
              disabled={safeCurrentPage >= totalPages || loading}
              className="h-7 w-7 p-0 shrink-0"
              title="Página siguiente"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Bloque Cuadrado de Búsqueda con IA y Switch de Control */}
        <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg border border-border/80 bg-card/80 backdrop-blur-xs shadow-xs w-auto shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className={`h-3.5 w-3.5 shrink-0 transition-colors ${
              searching ? "animate-spin text-primary" : "text-muted-foreground"
            }`} />
            <div className="flex flex-col">
              <span className="text-xs font-semibold leading-tight text-foreground whitespace-nowrap">
                {searching ? "Buscando ofertas con IA..." : "Buscador con IA"}
              </span>
              <span className="text-3xs text-muted-foreground whitespace-nowrap hidden sm:inline-block">
                {searching
                  ? rawJobs.length > 0
                    ? `${rawJobs.length} encontradas hasta el momento`
                    : "Rastreando portales..."
                  : "En pausa (apaga o enciende)"}
              </span>
            </div>
          </div>

          <div className="h-4 w-px bg-border/60 mx-0.5" />

          {/* Switch interactivo para Activar o Desactivar la búsqueda en tiempo real */}
          <div className="flex items-center gap-1.5">
            <Switch
              checked={searching}
              onCheckedChange={handleToggleSearch}
              disabled={toggleLoading || (!searching && !hasActiveCv)}
              id="ai-search-toggle"
              className="scale-90 shrink-0"
            />
            <label
              htmlFor="ai-search-toggle"
              className="text-3xs font-medium text-muted-foreground cursor-pointer select-none hidden lg:inline-block"
            >
              {searching ? "Activo" : "Pausado"}
            </label>
          </div>
        </div>

        {/* Acciones globales (solo iconos para dar a entender lo que hacen) */}
        <div className="flex items-center gap-2 w-auto shrink-0">
          {/* Botón Actualizar (solo icono) */}
          <Button
            size="sm"
            variant="outline"
            onClick={handleRefresh}
            disabled={loading}
            className="h-8 w-8 p-0 shrink-0"
            title="Actualizar candidaturas y ofertas"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-primary" : ""}`} />
          </Button>

          {/* Botón de Purga / Vaciar Historial (solo icono) */}
          <PurgeHistoryButton
            iconOnly={true}
            onHistoryCleared={() => {
              fetchJobs();
              loadFacets();
            }}
          />

          {/* Botón Ocultar / Mostrar Filtros (solo visible cuando hay un CV activo, solo icono) */}
          {hasActiveCv && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowCvPanel(!showCvPanel)}
              className="h-8 w-8 p-0 shrink-0"
              title={showCvPanel ? "Ocultar Filtros" : "Mostrar Filtros"}
            >
              <Filter className={`h-3.5 w-3.5 ${showCvPanel ? "text-primary" : "text-muted-foreground"}`} />
            </Button>
          )}
        </div>
      </div>

      {/* Estructura: Filtros laterales (solo si hay CV activo y no están ocultos) | Listado a la Derecha */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
        {hasActiveCv && showCvPanel && (
          <aside className="lg:col-span-4 xl:col-span-3 space-y-4">
            <JobFilters
              facets={facets}
              filters={filters}
              onFilterChange={updateFilter}
              onSubmitSearch={handleSearchSubmit}
              onResetFilters={handleResetFilters}
              onSaveCriteria={handleSaveCriteria}
            />
          </aside>
        )}

        <section className={`${hasActiveCv && showCvPanel ? "lg:col-span-8 xl:col-span-9" : "lg:col-span-12"} space-y-4`}>
          {/* Listado de Ofertas en cuadrícula */}
          <div className="space-y-3">

            {/* Banner de error explícito de comunicación sin fallbacks engañosos */}
            {apiError && (
              <div className="p-3 rounded-lg border border-destructive/30 bg-destructive/10 text-destructive text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Error de comunicación directa con el backend: {apiError}</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => fetchJobs()}
                  className="h-7 text-xs border-destructive/30 hover:bg-destructive/15 text-destructive"
                >
                  Reintentar
                </Button>
              </div>
            )}

            {/* Cuadrícula de Ofertas: Si hay ofertas encontradas, mostrar siempre una tarjeta por cada oferta encontrada */}
            {paginatedItems.length > 0 ? (
              <div
                className={`grid grid-cols-1 sm:grid-cols-2 ${
                  showCvPanel
                    ? "lg:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-4"
                    : "lg:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-5"
                } gap-3 sm:gap-3.5`}
              >
                {paginatedItems.map((job: JobListItem) => (
                  <JobCard
                    key={job.id}
                    job={job}
                    onOpenDetail={handleOpenDetail}
                    onUpdateStatus={handleUpdateStatus}
                    onUpdateJob={handleJobUpdated}
                    onDeleteJob={handleDeleteJob}
                    onEvaluateJob={handleEvaluateJob}
                  />
                ))}
              </div>
            ) : searching || loading ? (
              /* Si aún no hay ofertas en base de datos y está cargando/buscando, mostrar tarjetas individuales en carga */
              <div
                className={`grid grid-cols-1 sm:grid-cols-2 ${
                  showCvPanel
                    ? "lg:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-4"
                    : "lg:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-5"
                } gap-3 sm:gap-3.5`}
              >
                {[...Array(8)].map((_, i) => (
                  <Card
                    key={i}
                    className="border border-border/60 bg-card/60 backdrop-blur-xs p-3.5 space-y-3 animate-pulse overflow-hidden relative shadow-xs"
                  >
                    <div className="flex items-center justify-between">
                      <div className="h-4 w-16 bg-primary/20 rounded-full" />
                      <div className="h-3.5 w-12 bg-muted rounded" />
                    </div>
                    <div className="space-y-1.5 pt-1">
                      <div className="h-4 bg-muted/80 rounded w-4/5" />
                      <div className="h-3 bg-muted/50 rounded w-3/5" />
                    </div>
                    <div className="pt-2 border-t border-border/30 space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="h-3 bg-muted/40 rounded w-1/3" />
                        <div className="h-3 bg-muted/40 rounded w-1/4" />
                      </div>
                      <div className="h-1.5 bg-primary/20 rounded-full w-full" />
                    </div>
                    <div className="flex items-center justify-center pt-2 text-2xs text-muted-foreground/80 gap-1.5">
                      <RefreshCw className="h-3 w-3 animate-spin text-primary" />
                      <span>Cargando oferta {i + 1}...</span>
                    </div>
                  </Card>
                ))}
              </div>
            ) : (
              /* Sin ofertas */
              <Card className="border-dashed bg-card/40">
                <CardContent className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground space-y-3">
                  <Briefcase className="h-10 w-10 text-muted-foreground/50" />
                  <p className="text-sm font-semibold text-foreground">
                    {!hasActiveCv
                      ? "Sin currículum activo seleccionado"
                      : viewTab === "discarded"
                      ? "No tienes ofertas descartadas"
                      : "No se encontraron candidaturas"}
                  </p>
                  <p className="text-xs max-w-md text-muted-foreground">
                    {!hasActiveCv
                      ? "Sube o selecciona un currículum en la barra superior para activar los filtros y la búsqueda personalizada de ofertas."
                      : viewTab === "discarded"
                      ? "Las ofertas que descartes pulsando el icono '✕' en su tarjeta aparecerán aquí para que puedas revisarlas o recuperarlas en cualquier momento."
                      : "No hay ofertas que coincidan con los filtros aplicados o aún no has lanzado una búsqueda."}
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
        </section>
      </div>

      {/* Modal de Detalle de Oferta Modular */}
      <JobDetailDialog
        open={detailModalOpen}
        onOpenChange={setDetailModalOpen}
        jobDetail={selectedJobDetail}
        loading={detailLoading}
        onUpdateStatus={handleUpdateStatus}
        onDeleteJob={handleDeleteJob}
      />
    </div>
  );
}
