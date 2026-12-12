import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import continentalLogo from '@/assets/continental_real.png';
import { flujoService, type Flujo } from '@/services/flujoService';
import { formatDateTime, getFullImageUrl } from '@/lib/utils';
import type { FotoEvidencia } from '@/services/ordenElectricaService';

const celda: React.CSSProperties = { padding: '6px 10px', border: '1px solid #999', verticalAlign: 'top', overflowWrap: 'anywhere' };
const TEXTO_MOMENTO: Record<string, string> = { Antes: 'Antes', Despues: 'Después' };

/** Fotos de una falla o actividad para el anexo (cada una con su momento, quién la subió y cuándo) */
function FotosAnexo({ fotos }: { fotos: FotoEvidencia[] }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {fotos.map((f) => (
        <figure key={f.id} style={{ margin: 0, width: 170, breakInside: 'avoid' }}>
          <img src={getFullImageUrl(f.url)} alt={`Foto del ${(TEXTO_MOMENTO[f.momento ?? ''] ?? '').toLowerCase()}`}
            style={{ width: 170, height: 128, objectFit: 'cover', border: '1px solid #999' }} />
          <figcaption style={{ fontSize: 10 }}>
            <strong>{TEXTO_MOMENTO[f.momento ?? ''] ?? 'Foto'}</strong>{f.subidoPor ? ` · ${f.subidoPor}` : ''} · {formatDateTime(f.fecha)}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

/**
 * Formato de entrega imprimible del flujo de equipos eléctricos (versión 2, correo del 04-dic): datos del equipo y de la
 * orden, folio del reporte, área, diagnóstico (fallas) y trabajo realizado, y en lugar de firmas el campo «Recibido» con
 * el nombre del Líder y la fecha y hora en que aprobó la entrega desde su cuenta (o «Aprobada por el Administrador en
 * lugar del Líder» con su motivo). Lleva un anexo con la evidencia fotográfica (antes y después) por falla o actividad.
 * Se puede imprimir desde que el equipo está en su área.
 */
export function FormatoEntregaPage() {
  const { id } = useParams();
  const [flujo, setFlujo] = useState<Flujo | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let vigente = true;
    void flujoService.deOrden(Number(id)).then((r) => {
      if (!vigente) return;
      if (r.success && r.data) setFlujo(r.data);
      else setError(r.message || 'No se pudo cargar la orden');
    });
    return () => { vigente = false; };
  }, [id]);

  if (error) return <p style={{ padding: 24 }}>{error}</p>;
  if (!flujo) return <p style={{ padding: 24 }}>Cargando…</p>;
  const e = flujo.electrico;
  const malos = e?.checklist.flatMap((c) => c.actividades.filter((a) => a.resultado === 'Malo').map((a) => ({ ...a, categoria: c.nombre }))) ?? [];
  const revisadas = e?.checklist.reduce((n, c) => n + c.actividades.filter((a) => a.resultado).length, 0) ?? 0;
  const total = e?.checklist.reduce((n, c) => n + c.actividades.length, 0) ?? 0;
  const fallas = e?.fallas ?? [];
  const verHorometro = e?.verHorometro ?? e?.horometro != null;
  // Orden de la versión anterior (22-nov): firma física registrada por el técnico
  const versionAnterior = (e?.documentos.length ?? 0) > 0;
  const recibio = e?.liderFirma ?? e?.aproboEntrega;
  const anexoFallas = fallas.filter((f) => (f.fotos?.length ?? 0) > 0);
  const anexoActividades = e?.checklist.flatMap((c) => c.actividades.filter((a) => (a.fotos?.length ?? 0) > 0)) ?? [];

  return (
    <div style={{ background: '#fff', minHeight: '100vh', padding: 'min(24px, 4vw)', color: '#000', fontSize: 13 }} data-testid="formato-entrega-pagina">
      <style>{'@media print { .no-imprimir { display: none !important; } @page { size: letter; margin: 14mm; } }'}</style>
      <div className="no-imprimir" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        <button type="button" onClick={() => window.print()} style={{ padding: '8px 16px', border: '1px solid #333', borderRadius: 8 }}>Imprimir</button>
      </div>
      <div style={{ maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottom: '3px solid #ffa500', paddingBottom: 8 }}>
          <img src={continentalLogo} alt="Continental" style={{ height: 34 }} />
          <div style={{ textAlign: 'right' }}>
            <p style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>FORMATO DE ENTREGA DE EQUIPO</p>
            <p style={{ margin: 0 }}>{e?.esPreventivo ? `Mantenimiento preventivo ${e?.tipoRevision ?? ''}` : 'Mantenimiento correctivo'}</p>
          </div>
        </div>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <tbody>
            <tr><td style={celda}><strong>Orden de trabajo</strong></td><td style={celda}>{flujo.ordenFolio}</td><td style={celda}><strong>Folio del reporte</strong></td><td style={celda} data-testid="formato-folio-reporte">{e?.folioReporte ?? flujo.reporteFolio ?? '—'}</td></tr>
            <tr><td style={celda}><strong>Equipo</strong></td><td style={celda}>{flujo.vehiculoTipo} {flujo.vehiculoCodigo}</td><td style={celda}><strong>Número económico</strong></td><td style={celda}>{e?.numeroEconomico ?? '—'}</td></tr>
            <tr>
              {verHorometro
                ? <><td style={celda}><strong>Horómetro</strong></td><td style={celda}>{e?.horometro != null ? `${e.horometro} h` : '—'}</td></>
                : <><td style={celda}><strong>Estado de la orden</strong></td><td style={celda}>{e?.estadoOrden ?? '—'}</td></>}
              <td style={celda}><strong>Proveedor</strong></td><td style={celda}>{e?.empresa ?? '—'}</td>
            </tr>
            {!e?.esPreventivo && (
              <tr><td style={celda}><strong>Tipo de reporte</strong></td><td style={celda} data-testid="formato-tipo-reporte">{e?.tipoReporte ?? (e?.fechaReclasificacion ? 'Preventivo reclasificado' : '—')}</td>
                <td style={celda}><strong>Reportó</strong></td><td style={celda}>{flujo.reportadoPorNombre ?? '—'}</td></tr>
            )}
            <tr><td style={celda}><strong>Área</strong></td><td style={celda} data-testid="formato-area">{e?.area ?? '—'}</td><td style={celda}><strong>Encargado del taller</strong></td><td style={celda}>{e?.encargado ?? '—'}</td></tr>
            <tr><td style={celda}><strong>Técnico</strong></td><td style={celda}>{e?.tecnico ?? '—'}</td><td style={celda}><strong>Fecha de impresión</strong></td><td style={celda}>{formatDateTime(new Date().toISOString())}</td></tr>
          </tbody>
        </table>
        {!e?.esPreventivo && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {e?.fechaReclasificacion && (
              <p style={{ margin: 0 }}><strong>Preventivo reclasificado a correctivo</strong>{e.motivoReclasificacion ? `: ${e.motivoReclasificacion}` : ''}</p>
            )}
            <p style={{ fontWeight: 700, margin: 0 }}>Falla reportada{e?.tipoReporte ? `: ${e.tipoReporte}` : ''}</p>
            <p style={{ margin: 0 }}>{flujo.reporteDescripcion ?? '—'}</p>
            <p style={{ fontWeight: 700, margin: 0 }}>Diagnóstico ({fallas.length} falla{fallas.length === 1 ? '' : 's'})</p>
            {fallas.length === 0 ? <p style={{ margin: 0 }}>—</p> : (
              <table style={{ borderCollapse: 'collapse', width: '100%' }} data-testid="formato-fallas">
                <thead>
                  <tr><th style={{ ...celda, textAlign: 'left' }}>Categoría</th><th style={{ ...celda, textAlign: 'left' }}>Componente</th><th style={{ ...celda, textAlign: 'left' }}>Tipo de falla</th><th style={{ ...celda, textAlign: 'left' }}>Resultado</th></tr>
                </thead>
                <tbody>
                  {fallas.map((f) => (
                    <tr key={f.id}>
                      <td style={celda}>{f.categoria}</td>
                      <td style={celda}>{f.esOtro ? `Otro: ${f.componente}` : f.componente}{f.observacion ? ` — ${f.observacion}` : ''}</td>
                      <td style={celda}>{f.tipoFalla}</td>
                      <td style={celda}>{f.resuelta ? 'Resuelta' : f.observacionResolucion ? `No resuelta: ${f.observacionResolucion}` : 'Pendiente'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p style={{ fontWeight: 700, margin: 0 }}>Trabajo realizado</p>
            <p style={{ margin: 0 }}>{e?.trabajoRealizado || e?.diagnostico || '—'}</p>
            {e?.resultadoPruebas && (<><p style={{ fontWeight: 700, margin: 0 }}>Pruebas operativas</p><p style={{ margin: 0 }}>{e.resultadoPruebas}</p></>)}
            {total > 0 && (
              <p style={{ margin: 0 }}>Checklist del preventivo (antes de reclasificar): {revisadas} de {total} actividades revisadas · {malos.length} en mal estado</p>
            )}
          </div>
        )}
        {e?.esPreventivo && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <p style={{ fontWeight: 700, margin: 0 }}>Checklist: {revisadas} de {total} actividades revisadas · {malos.length} en mal estado</p>
            {malos.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {malos.map((a) => <li key={a.id}>{a.numero} {a.descripcion}{a.salida === 'ReparacionMenor' ? ' (reparación menor)' : a.salida === 'RequiereReparacion' ? ' (requiere reparación)' : ''}{a.observacion ? ` — ${a.observacion}` : ''}</li>)}
              </ul>
            )}
            <p style={{ margin: 0 }}>
              Código de falla: {e.codigoFallaEncontrado == null ? '—' : e.codigoFallaEncontrado ? `Sí (${e.codigoFalla ?? ''}), resuelto: ${e.codigoFallaResuelto ? 'Sí' : 'No'}` : 'No'}
            </p>
            {e.trabajoRealizado && <p style={{ margin: 0 }}>Notas: {e.trabajoRealizado}</p>}
          </div>
        )}
        {versionAnterior ? (
          <>
            <p style={{ margin: 0 }}>El área recibe el equipo en condiciones de operar y firma de conformidad.</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40, marginTop: 40 }}>
              <div style={{ textAlign: 'center' }}><div style={{ borderTop: '1px solid #000', paddingTop: 4 }}>Entrega: técnico del taller</div><div>{e?.tecnico ?? ''}</div></div>
              <div style={{ textAlign: 'center' }}><div style={{ borderTop: '1px solid #000', paddingTop: 4 }}>Recibe: Líder del área</div><div data-testid="formato-lider-firma">{e?.liderFirma ?? ''}</div></div>
            </div>
            {e?.fechaAprobacionEntrega && (
              <p style={{ margin: 0, fontSize: 11, color: '#444' }}>
                Firma registrada en el sistema{e.aproboEntrega ? ` por ${e.aproboEntrega}` : ''} el {formatDateTime(e.fechaAprobacionEntrega)}; equipo liberado (Operativo).
              </p>
            )}
          </>
        ) : (
          <table style={{ borderCollapse: 'collapse', width: '100%' }} data-testid="formato-recibido">
            <tbody>
              <tr>
                <td style={{ ...celda, width: '22%' }}><strong>Entregó</strong></td>
                <td style={celda}>{e?.tecnico ?? '—'}{e?.empresa ? ` (${e.empresa})` : ''}</td>
              </tr>
              <tr>
                <td style={celda}><strong>Recibido</strong></td>
                <td style={celda} data-testid="formato-lider-firma">
                  {e?.fechaAprobacionEntrega
                    ? <>{recibio ?? '—'} · {formatDateTime(e.fechaAprobacionEntrega)}{e.aprobadaPorAdmin
                      ? <><br /><strong>Aprobada por el Administrador en lugar del Líder</strong>{e.motivoAprobacionAdmin ? `: ${e.motivoAprobacionAdmin}` : ''}</>
                      : ' (Líder del área, aprobó la entrega en el sistema)'}</>
                    : 'Pendiente: el Líder del área aprueba la entrega desde su cuenta.'}
                </td>
              </tr>
              {e?.fechaAprobacionFinal && (
                <tr><td style={celda}><strong>Aprobación final</strong></td><td style={celda}>{e.aproboFinal ? `${e.aproboFinal} · ` : ''}{formatDateTime(e.fechaAprobacionFinal)}</td></tr>
              )}
            </tbody>
          </table>
        )}
        {(anexoFallas.length > 0 || anexoActividades.length > 0) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, breakBefore: 'page' }} data-testid="formato-anexo">
            <p style={{ fontSize: 15, fontWeight: 700, margin: 0, borderBottom: '2px solid #ffa500', paddingBottom: 4 }}>Anexo: evidencia fotográfica</p>
            {anexoFallas.map((f) => (
              <div key={`f-${f.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 4, breakInside: 'avoid' }}>
                <p style={{ margin: 0, fontWeight: 600 }}>Falla: {f.categoria} · {f.esOtro ? `Otro: ${f.componente}` : f.componente} · {f.tipoFalla}</p>
                <FotosAnexo fotos={f.fotos ?? []} />
              </div>
            ))}
            {anexoActividades.map((a) => (
              <div key={`a-${a.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 4, breakInside: 'avoid' }}>
                <p style={{ margin: 0, fontWeight: 600 }}>Actividad {a.numero} {a.descripcion}{a.observacion ? ` — ${a.observacion}` : ''}</p>
                <FotosAnexo fotos={a.fotos ?? []} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
