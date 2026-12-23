"use client";

import React, { useState, useEffect } from "react";
import {
  Building,
  MapPin,
  Calendar,
  ExternalLink,
  Download,
  FileText,
  Mail,
  Eye,
  RefreshCw,
  Sparkles,
  X,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { JobListItem } from "@/types";
import { formatDateTime, resolveExternalJobUrl } from "@/lib/utils";
import { APPLICATION_STATUSES, PORTAL_SOURCES, ApplicationStatusKey } from "@/lib/constants";
import { api } from "@/lib/api";

import { toast } from "sonner";

import { JobScoreBadge, JobStatusBadge, JobModalityBadge } from "./job-badges";

interface JobCardProps {
  job: JobListItem;
  onOpenDetail: (id: number) => void;
  onUpdateStatus?: (id: number, newStatus: string) => void;
  onUpdateJob?: (updatedJob: JobListItem) => void;
  onDeleteJob?: (id: number) => void;
  onEvaluateJob?: (id: number) => void;
}

export function JobCard({ job, onOpenDetail, onUpdateStatus, onUpdateJob, onDeleteJob, onEvaluateJob }: JobCardProps) {
  const sourceMeta = PORTAL_SOURCES[job.source as keyof typeof PORTAL_SOURCES];
  const isEvaluating = job.status === "evaluating";
  const isDiscarded = job.status === "discarded";

  const [hasCv, setHasCv] = useState<boolean>(!!job.has_cv);
  const [hasLetter, setHasLetter] = useState<boolean>(!!job.has_letter);
  const [isGenerating, setIsGenerating] = useState<boolean>(job.status === "generating_docs");
  const [isDiscarding, setIsDiscarding] = useState<boolean>(false);

  const isEvaluated = Boolean(
    (job.score !== null && job.score !== undefined && job.status !== "discovered" && job.status !== "evaluating") ||
    hasCv ||
    hasLetter
  );

  const handleToggleDiscard = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onUpdateStatus || isDiscarding) return;
    setIsDiscarding(true);
    const newStatus = isDiscarded ? "evaluated" : "discarded";
    onUpdateStatus(job.id, newStatus);
  };

  useEffect(() => {
    setIsDiscarding(false);
  }, [job.status]);

  useEffect(() => {
    setHasCv(!!job.has_cv);
    setHasLetter(!!job.has_letter);
    if (job.status === "generating_docs") {
      setIsGenerating(true);
    }
  }, [job.has_cv, job.has_letter, job.status]);

  const handleGenerateDocs = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isGenerating) return;

    setIsGenerating(true);
    toast.promise(api.generateJobDocuments(job.id), {
      loading: `Generando carta de presentación con IA para "${job.title.slice(0, 32)}..."`,
      success: (res) => {
        setHasCv(!!res.has_cv);
        setHasLetter(true);
        if (onUpdateJob) {
          onUpdateJob({
            ...job,
            has_cv: !!res.has_cv,
            has_letter: true,
            status: "evaluated",
          });
        }
        setIsGenerating(false);
        return "Carta de presentación lista para descargar.";
      },
      error: (err) => {
        setIsGenerating(false);
        return `Error generando carta: ${err.message || err}`;
      },
    });
  };

  return (
    <Card
      className={`group flex flex-col justify-between hover:border-primary/50 hover:shadow-md transition-all duration-200 bg-card/80 backdrop-blur-sm border rounded-xl overflow-hidden h-full ${
        isDiscarded ? "opacity-75 hover:opacity-100 border-dashed border-border/80" : ""
      } ${isDiscarding ? "pointer-events-none opacity-40 select-none scale-[0.98]" : ""}`}
    >
      <CardContent className="p-3 sm:p-3.5 flex flex-col h-full justify-between space-y-3">
        {/* Cabecera de la Tarjeta: tags | sitio | modalidad | ojo */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 flex-wrap min-w-0">
              <JobScoreBadge score={job.score} isEvaluating={isEvaluating} size="sm" />
              <JobStatusBadge status={job.status} size="sm" />
              <span className="text-3xs font-medium px-1.5 py-0.5 rounded bg-muted/90 text-muted-foreground shrink-0">
                {sourceMeta ? sourceMeta.label : job.source}
              </span>
              <JobModalityBadge job={job} size="sm" />
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onOpenDetail(job.id)}
              className="h-6 w-6 p-0 rounded-md shrink-0 text-muted-foreground/60 hover:text-foreground hover:bg-muted/80 transition-colors"
              title="Ver detalles de la oferta"
            >
              <Eye className="h-3.5 w-3.5" />
            </Button>
          </div>

          {/* Título de la oferta con límite de 2 líneas */}
          <h3 className="text-xs sm:text-sm font-semibold text-foreground group-hover:text-primary transition-colors leading-snug">
            <a
              href={resolveExternalJobUrl(job.canonical_url, job.source)}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline flex items-start gap-1"
              title={job.title}
            >
              <span className="line-clamp-2">{job.title}</span>
              <ExternalLink className="h-3 w-3 shrink-0 opacity-40 group-hover:opacity-100 transition-opacity mt-0.5" />
            </a>
          </h3>

          {/* Metadatos esenciales: Empresa, Ubicación y Fecha */}
          <div className="space-y-1 text-2xs text-muted-foreground pt-0.5">
            <div className="flex items-center gap-1.5 truncate">
              <Building className="h-3 w-3 shrink-0 text-muted-foreground/70" />
              <span className="truncate font-medium text-foreground/80" title={job.company}>
                {job.company || "Empresa Confidencial"}
              </span>
            </div>

            <div className="flex items-center gap-1.5 truncate" title={job.location}>
              <MapPin className="h-3 w-3 shrink-0 text-muted-foreground/70" />
              <span className="truncate">{job.location || "España"}</span>
            </div>

            <div className="flex items-center gap-1 text-3xs text-muted-foreground/60">
              <Calendar className="h-2.5 w-2.5 shrink-0" />
              <span>{formatDateTime(job.created_at)}</span>
            </div>
          </div>
        </div>

        {/* Pie de la Tarjeta: Acciones de descarga, botón de generación y descarte */}
        <div className="pt-2 border-t border-border/40 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            {hasCv ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => window.open(api.getDocumentUrl(job.id, "cv_pdf"), "_blank")}
                title="Descargar CV adaptado en PDF"
                className="h-7 w-7 p-0 flex items-center justify-center shrink-0 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10"
              >
                <FileText className="h-3.5 w-3.5" />
              </Button>
            ) : null}

            {hasLetter ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => window.open(api.getDocumentUrl(job.id, "letter_pdf"), "_blank")}
                title="Descargar Carta adaptada en PDF"
                className="h-7 w-7 p-0 flex items-center justify-center shrink-0 text-blue-400 hover:text-blue-300 hover:bg-blue-500/10"
              >
                <Mail className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5 ml-auto">
            {/* Botón de Analizar con IA (solo si está en estado 'discovered' y sin evaluar) */}
            {job.status === "discovered" && !isEvaluated && !isEvaluating && onEvaluateJob && (
              <Button
                size="sm"
                variant="outline"
                disabled={isDiscarding}
                onClick={(e) => {
                  e.stopPropagation();
                  onEvaluateJob(job.id);
                }}
                title="Analizar compatibilidad de esta oferta con IA"
                className="h-7 px-2 text-3xs font-semibold flex items-center gap-1 bg-primary/10 text-primary border-primary/30 hover:bg-primary/20 hover:border-primary/50 shadow-xs shrink-0"
              >
                <Sparkles className="h-3 w-3" />
                <span>Analizar</span>
              </Button>
            )}

            {/* Indicador mientras se está analizando */}
            {isEvaluating && (
              <span className="h-7 px-2 text-3xs font-medium flex items-center gap-1 text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-md shrink-0">
                <RefreshCw className="h-3 w-3 animate-spin" />
                <span>Analizando...</span>
              </span>
            )}

            {/* Botón de Generar Carta de Presentación bajo demanda (solo icono) */}
            {(isEvaluated || isGenerating) && (
              <Button
                size="sm"
                variant={hasLetter ? "ghost" : "outline"}
                disabled={isGenerating}
                onClick={handleGenerateDocs}
                title={
                  hasLetter
                    ? "Regenerar carta de presentación con IA"
                    : "Generar carta de presentación para esta oferta"
                }
                className={`h-7 w-7 p-0 flex items-center justify-center shrink-0 transition-all ${
                  hasLetter
                    ? "text-muted-foreground hover:text-primary hover:bg-primary/10"
                    : "bg-primary/10 text-primary border-primary/30 hover:bg-primary/20 hover:border-primary/50 shadow-xs"
                }`}
              >
                {isGenerating ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
                ) : hasLetter ? (
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-primary animate-pulse" />
                )}
              </Button>
            )}

            {/* Botón de Descartar / Recuperar oferta (intercambiado al pie, solo icono) */}
            {onUpdateStatus && (
              <Button
                size="sm"
                variant="ghost"
                disabled={isDiscarding}
                onClick={handleToggleDiscard}
                className={`h-7 w-7 p-0 rounded-md shrink-0 transition-colors flex items-center justify-center ${
                  isDiscarded
                    ? "text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/15"
                    : "text-muted-foreground/60 hover:text-rose-400 hover:bg-rose-500/15"
                }`}
                title={isDiscarded ? "Recuperar a ofertas activas" : "Descartar oferta"}
              >
                {isDiscarded ? <RotateCcw className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
              </Button>
            )}

            {/* Eliminar permanentemente de la BD para que se reevalúe al encontrarla de nuevo */}
            {isDiscarded && onDeleteJob && (
              <Button
                size="sm"
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteJob(job.id);
                }}
                className="h-7 w-7 p-0 rounded-md shrink-0 text-muted-foreground/60 hover:text-rose-400 hover:bg-rose-500/15"
                title="Eliminar de la BD (se reevaluará desde cero si se vuelve a encontrar)"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
