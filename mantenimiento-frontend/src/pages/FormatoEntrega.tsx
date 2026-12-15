import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import logoStill from '@/assets/formato-ot/still.png';
import logoIpl from '@/assets/formato-ot/ipl.png';
import logoHyundai from '@/assets/formato-ot/hyundai.png';
import { flujoService, type Flujo } from '@/services/flujoService';
import { formatDate, formatDateTime, getFullImageUrl } from '@/lib/utils';
import type { FotoEvidencia } from '@/services/ordenElectricaService';

/*
 * Orden de trabajo del flujo de equipos eléctricos en el formato oficial del proveedor (VES-FMT-12 Rev.00 de Inter
 * Price Logística, recibido el 14-dic; EQE-33). Reproduce la hoja de Excel del proveedor (12 columnas B..M, mismas
 * celdas combinadas, encabezados negros y renglones subrayados) y la llena con los datos de la OT. En lugar de la
 * firma del cliente lleva «Recibido»: el Líder del área y la fecha y hora en que aprobó la entrega en la plataforma
 * (o «Aprobada por el Administrador en lugar del Líder» con su motivo). Después va el anexo de evidencia fotográfica
 * (antes y después) por falla o actividad. Se imprime o se guarda como PDF desde el navegador.
 */

/** px por punto de alto de renglón del Excel (la hoja cabe en una carta vertical con holgura para unas líneas más) */
const PT = 1;
const NEGRO = '#262626';
const COLUMNAS = 12;

const etiqueta: CSSProperties = { fontWeight: 700, fontSize: 9, whiteSpace: 'nowrap', padding: '0 3px', verticalAlign: 'bottom' };
const valor: CSSProperties = { borderBottom: '1px solid #000', fontSize: 10, padding: '0 4px 1px', verticalAlign: 'bottom', overflowWrap: 'anywhere' };
const opcion: CSSProperties = { fontSize: 9, padding: '0 3px', verticalAlign: 'middle', whiteSpace: 'nowrap' };
const encabezado: CSSProperties = { background: NEGRO, color: '#fff', fontWeight: 700, fontSize: 10.5, textAlign: 'center', letterSpacing: 1, verticalAlign: 'middle', printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' };
const caja: CSSProperties = { border: '1px solid #000', fontSize: 9.5, padding: '1px 4px', verticalAlign: 'middle', overflowWrap: 'anywhere' };
const cajaTitulo: CSSProperties = { ...caja, fontWeight: 700, fontSize: 9, textAlign: 'center' };

/** Renglón del formato con el alto del Excel (en puntos); crece si el texto no cabe */
function Fila({ pt, children, testid }: { pt: number; children?: ReactNode; testid?: string }) {
  return <tr style={{ height: Math.round(pt * PT) }} data-testid={testid}>{children ?? <td colSpan={COLUMNAS} />}</tr>;
}

/** Casilla del formato (☐ / ☒) dibujada con CSS para que se imprima igual en cualquier equipo */
function Casilla({ marcada, testid }: { marcada: boolean; testid?: string }) {
  return (
    <td style={{ textAlign: 'center', verticalAlign: 'middle' }}>
      <span data-testid={testid} data-marcada={marcada ? 'si' : 'no'} style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 12, height: 12,
        border: '1px solid #000', fontSize: 10, fontWeight: 700, lineHeight: 1,
      }}>{marcada ? 'X' : ''}</span>
    </td>
  );
}

const TEXTO_MOMENTO: Record<string, string> = { Antes: 'Antes', Despues: 'Después' };
const TEXTO_SALIDA: Record<string, string> = { ReparacionMenor: 'reparación menor', RequiereReparacion: 'requiere reparación' };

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

const cantidad = (n: number) => String(Number(n.toFixed(2)));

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

  // Nombre sugerido al guardar como PDF
  useEffect(() => {
    if (!flujo?.ordenFolio) return;
    const anterior = document.title;
    document.title = `VES-FMT-12 Orden de trabajo ${flujo.ordenFolio}`;
    return () => { document.title = anterior; };
  }, [flujo?.ordenFolio]);

  if (error) return <p style={{ padding: 24 }}>{error}</p>;
  if (!flujo) return <p style={{ padding: 24 }}>Cargando…</p>;
  const e = flujo.electrico;
  const preventivo = !!e?.esPreventivo;
  const checklist = e?.checklist ?? [];
  const malos = checklist.flatMap((c) => c.actividades.filter((a) => a.resultado === 'Malo'));
  const revisadas = checklist.reduce((n, c) => n + c.actividades.filter((a) => a.resultado).length, 0);
  const total = checklist.reduce((n, c) => n + c.actividades.length, 0);
  const fallas = e?.fallas ?? [];
  const verHorometro = e?.verHorometro ?? e?.horometro != null;
  // Orden de la versión anterior (22-nov): firma física registrada por el técnico
  const versionAnterior = (e?.documentos.length ?? 0) > 0;
  const recibio = e?.liderFirma ?? e?.aproboEntrega;
  const anexoFallas = fallas.filter((f) => (f.fotos?.length ?? 0) > 0);
  const anexoActividades = checklist.flatMap((c) => c.actividades.filter((a) => (a.fotos?.length ?? 0) > 0));

  // Tipo de equipo del formato a partir del tipo de vehículo
  const tipo = flujo.vehiculoTipo ?? '';
  const tipoEquipo = /montacarga/i.test(tipo) ? 'MONTACARGAS' : /bater[ií]a/i.test(tipo) ? 'BATERIA' : /cargador/i.test(tipo) ? 'CARGADOR' : 'OTRO';
  // «Equipo funcionando»: el trabajo terminó (pruebas aprobadas o checklist completo) y la orden no se canceló ni rechazó
  const funcionando = !!e?.fechaTerminoTrabajo && !flujo.cancelada && !e?.fechaRechazoDefinitivo;

  const descripcion: ReactNode[] = [];
  const trabajo: ReactNode[] = [];
  if (!preventivo) {
    if (e?.fechaReclasificacion) descripcion.push(`Preventivo reclasificado a correctivo${e.motivoReclasificacion ? `: ${e.motivoReclasificacion}` : ''}`);
    descripcion.push(<>Reporte{e?.tipoReporte ? <> (<span data-testid="formato-tipo-reporte">{e.tipoReporte}</span>)</> : ''}: {flujo.reporteDescripcion ?? '—'}</>);
    for (const f of fallas) {
      descripcion.push(`Diagnóstico: ${f.categoria} › ${f.esOtro ? `Otro: ${f.componente}` : f.componente} · ${f.tipoFalla}${f.observacion ? ` — ${f.observacion}` : ''}`);
      trabajo.push(`${f.esOtro ? `Otro: ${f.componente}` : f.componente}: ${f.resuelta ? 'resuelta' : f.observacionResolucion ? `no resuelta — ${f.observacionResolucion}` : 'pendiente'}`);
    }
    if (e?.trabajoRealizado || e?.diagnostico) trabajo.push(e.trabajoRealizado || e.diagnostico || '');
    if (e?.resultadoPruebas) trabajo.push(`Pruebas operativas: ${e.resultadoPruebas}`);
    if (total > 0) trabajo.push(`Checklist del preventivo (antes de reclasificar): ${revisadas} de ${total} actividades revisadas · ${malos.length} en mal estado`);
  } else {
    descripcion.push(`Mantenimiento preventivo ${e?.tipoRevision ?? ''}`.trim());
    if (e?.codigoFallaEncontrado) descripcion.push(`Código de falla encontrado: ${e.codigoFalla ?? '—'}`);
    if (malos.length > 0) descripcion.push(`${malos.length} actividad${malos.length === 1 ? '' : 'es'} en mal estado (ver trabajo realizado)`);
    trabajo.push(`Checklist: ${revisadas} de ${total} actividades revisadas · ${malos.length} en mal estado`);
    for (const a of malos) {
      trabajo.push(`${a.numero} ${a.descripcion}${a.salida && TEXTO_SALIDA[a.salida] ? `: ${TEXTO_SALIDA[a.salida]}` : ''}${a.observacion ? ` — ${a.observacion}` : ''}`);
    }
    if (e?.codigoFallaEncontrado) trabajo.push(`Código de falla ${e.codigoFalla ?? ''}: ${e.codigoFallaResuelto ? 'resuelto' : 'no resuelto'}`);
    if (e?.trabajoRealizado) trabajo.push(`Notas: ${e.trabajoRealizado}`);
  }

  const instaladas = e?.refaccionesInstaladas ?? [];
  const requeridas = (e?.refacciones ?? [])
    .filter((r) => r.estado !== 'Cancelada' && r.estado !== 'EnInventario' && r.cantidad - r.cantidadRecibida > 0)
    .map((r) => ({ cantidad: r.cantidad - r.cantidadRecibida, numeroParte: r.numeroParte, descripcion: r.pieza }));
  const filasRefacciones = Math.max(7, instaladas.length, requeridas.length);

  // Técnico asignado y los que intervinieron en la orden (reasignaciones)
  const tecnicos = [...new Set([e?.tecnico, ...flujo.historial.filter((h) => /t[eé]cnico/i.test(h.rol ?? '')).map((h) => h.usuario)]
    .filter((x): x is string => !!x))];

  const lineas = (items: ReactNode[], minimo: number, testid: string) =>
    Array.from({ length: Math.max(minimo, items.length) }, (_, i) => (
      <Fila key={`${testid}-${i}`} pt={19.95} testid={i < items.length ? testid : undefined}>
        <td colSpan={COLUMNAS} style={{ ...valor, fontSize: 9.5 }}>{items[i] ?? ''}</td>
      </Fila>
    ));

  const recibido = e?.fechaAprobacionEntrega
    ? (
      <>
        <strong>{recibio ?? '—'}</strong>
        <div style={{ fontSize: 8.5 }}>
          {e.aprobadaPorAdmin
            ? <><strong>Aprobada por el Administrador en lugar del Líder</strong>{e.motivoAprobacionAdmin ? `: ${e.motivoAprobacionAdmin}` : ''} · {formatDateTime(e.fechaAprobacionEntrega)}</>
            : versionAnterior
              ? <>Firmó el documento físico · registrado el {formatDateTime(e.fechaAprobacionEntrega)}</>
              : <>Aprobó la entrega en la plataforma · {formatDateTime(e.fechaAprobacionEntrega)}</>}
        </div>
      </>
    )
    : <span style={{ fontSize: 8.5 }}>Pendiente: el Líder del área aprueba la entrega desde su cuenta.</span>;

  return (
    <div style={{ background: '#e5e5e5', minHeight: '100vh', padding: 'min(24px, 3vw)', color: '#000', fontFamily: 'Arial, Helvetica, sans-serif' }} data-testid="formato-entrega-pagina" className="formato-ot">
      <style>{`
        @page { size: letter portrait; margin: 9mm; }
        @media print {
          html, body, #root { background: #fff !important; }
          .no-imprimir { display: none !important; }
          .formato-ot { background: #fff !important; padding: 0 !important; }
          .hoja-ot { box-shadow: none !important; margin: 0 !important; padding: 0 !important; width: auto !important; }
        }
        .hoja-ot table { border-collapse: collapse; table-layout: fixed; width: 100%; }
        .hoja-ot td { padding: 0; line-height: 1.2; }
      `}</style>
      <div className="no-imprimir" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, maxWidth: 780, margin: '0 auto 12px' }}>
        <button type="button" onClick={() => window.print()} style={{ padding: '8px 16px', border: '1px solid #333', borderRadius: 8, background: '#fff' }}>
          Imprimir o guardar PDF
        </button>
      </div>

      <div className="hoja-ot" style={{ background: '#fff', width: 'min(780px, 100%)', margin: '0 auto', padding: '22px 20px', boxShadow: '0 2px 10px rgba(0,0,0,.2)', boxSizing: 'border-box' }}>
        <table data-testid="formato-ot">
          <colgroup>{Array.from({ length: COLUMNAS }, (_, i) => <col key={i} style={{ width: `${100 / COLUMNAS}%` }} />)}</colgroup>
          <tbody>
            {/* Renglones 1–4: logotipos y folios */}
            <tr style={{ height: Math.round(82 * PT) }}>
              <td colSpan={COLUMNAS} style={{ position: 'relative', verticalAlign: 'top' }}>
                <img src={logoStill} alt="STILL" style={{ position: 'absolute', left: 0, top: 0, height: 56 }} />
                <img src={logoIpl} alt="Inter Price Logística" style={{ position: 'absolute', left: '33.3%', top: 0, height: 54 }} />
                <img src={logoHyundai} alt="Hyundai Forklift" style={{ position: 'absolute', right: 0, top: 0, height: 41 }} />
                <div style={{ position: 'absolute', right: 0, top: Math.round(44 * PT), width: '25%', textAlign: 'center', lineHeight: 1.25 }}>
                  <div style={{ fontSize: 7.5 }}>FOLIO <strong style={{ fontSize: 10 }} data-testid="formato-folio">{flujo.ordenFolio ?? ''}</strong></div>
                  <div style={{ fontSize: 7.5 }}>FOLIO INTERNO <strong style={{ fontSize: 10 }} data-testid="formato-folio-reporte">{e?.folioReporte ?? flujo.reporteFolio ?? '—'}</strong></div>
                </div>
              </td>
            </tr>
            <Fila pt={25.95}>
              <td colSpan={6} style={{ fontWeight: 700, fontSize: 17, verticalAlign: 'middle' }}>ORDEN DE TRABAJO</td>
              <td colSpan={6} />
            </Fila>
            <Fila pt={16.05}>
              <td style={etiqueta}>FECHA</td>
              <td colSpan={5} style={valor}>{e?.fechaOrden ? formatDate(e.fechaOrden) : ''}</td>
              <td colSpan={6} />
            </Fila>
            <Fila pt={16.05}>
              <td colSpan={3} style={etiqueta}>HORARIO DE INICIO DE TRABAJO :</td>
              <td colSpan={2} style={valor} data-testid="formato-inicio">{e?.fechaInicioTrabajo ? formatDateTime(e.fechaInicioTrabajo) : ''}</td>
              <td colSpan={3} style={etiqueta}>HORARIO DE TERMINO DE TRABAJO :</td>
              <td colSpan={4} style={valor} data-testid="formato-termino">{e?.fechaTerminoTrabajo ? formatDateTime(e.fechaTerminoTrabajo) : ''}</td>
            </Fila>
            <Fila pt={16.05}>
              <td colSpan={2} style={etiqueta}>CLIENTE :</td>
              <td colSpan={4} style={valor}>Continental Tire - San Luis Potosí</td>
              <td colSpan={3} style={etiqueta}>PERSONA QUE REPORTA :</td>
              <td colSpan={3} style={valor}>{flujo.reportadoPorNombre ?? (preventivo || e?.fechaReclasificacion ? 'Preventivo programado' : '')}</td>
            </Fila>
            <Fila pt={16.05}>
              <td colSpan={2} style={etiqueta}>TIPO DE ORDEN :</td>
              <td style={opcion}>CORRECTIVO</td><Casilla marcada={!preventivo} testid="formato-tipo-correctivo" />
              <td style={opcion}>PREVENTIVO</td><Casilla marcada={preventivo} testid="formato-tipo-preventivo" />
              <td style={opcion}>DIAGNÓSTICO</td><Casilla marcada={false} />
              <td style={opcion}>DAÑO</td><Casilla marcada={false} />
              <td style={opcion}>ESPECIAL</td><Casilla marcada={false} />
            </Fila>
            <Fila pt={18}><td colSpan={COLUMNAS} style={encabezado}>DATOS&nbsp;&nbsp;DEL&nbsp;&nbsp;EQUIPO</td></Fila>
            <Fila pt={16.05}>
              <td colSpan={2} style={etiqueta}>TIPO DE EQUIPO :</td>
              <td colSpan={2} style={opcion}>MONTACARGAS</td><Casilla marcada={tipoEquipo === 'MONTACARGAS'} testid="formato-equipo-montacargas" />
              <td style={opcion}>BATERÍA</td><Casilla marcada={tipoEquipo === 'BATERIA'} />
              <td style={opcion}>CARGADOR</td><Casilla marcada={tipoEquipo === 'CARGADOR'} />
              <td style={opcion}>OTRO</td>
              <td colSpan={2} style={valor} data-testid="formato-equipo-otro">{tipoEquipo === 'OTRO' ? tipo : ''}</td>
            </Fila>
            <Fila pt={16.05}>
              <td colSpan={3} style={etiqueta}>EQUIPO FUNCIONANDO :</td>
              <td style={{ ...opcion, textAlign: 'right' }}>SÍ</td><Casilla marcada={funcionando} testid="formato-funcionando-si" />
              <td style={{ ...opcion, textAlign: 'right' }}>NO</td><Casilla marcada={!funcionando} testid="formato-funcionando-no" />
              <td colSpan={5} />
            </Fila>
            <Fila pt={16.05}>
              <td style={etiqueta}>MARCA :</td>
              <td colSpan={3} style={valor}>{e?.marca ?? ''}</td>
              <td style={etiqueta}>MODELO :</td>
              <td colSpan={3} style={valor}>{e?.modelo ?? ''}</td>
              <td style={etiqueta}>SERIE :</td>
              <td colSpan={3} style={valor}>{e?.numeroSerie ?? ''}</td>
            </Fila>
            <Fila pt={16.05}>
              <td colSpan={2} style={etiqueta}>NO. ECONÓMICO :</td>
              <td colSpan={3} style={valor}>{e?.numeroEconomico ?? flujo.vehiculoCodigo ?? ''}</td>
              <td colSpan={2} style={etiqueta}>HORÓMETRO :</td>
              <td colSpan={2} style={valor}>{verHorometro && e?.horometro != null ? `${e.horometro} h` : ''}</td>
              <td style={etiqueta}>ÁREA :</td>
              <td colSpan={2} style={valor} data-testid="formato-area">{e?.area ?? ''}</td>
            </Fila>
            <Fila pt={7.95} />
            <Fila pt={18}><td colSpan={COLUMNAS} style={encabezado}>DESCRIPCIÓN&nbsp;&nbsp;DE&nbsp;&nbsp;LA&nbsp;&nbsp;FALLA</td></Fila>
            {lineas(descripcion, 2, 'formato-descripcion')}
            <Fila pt={7.95} />
            <Fila pt={18}><td colSpan={COLUMNAS} style={encabezado}>TRABAJO&nbsp;&nbsp;REALIZADO</td></Fila>
            {/* Las 10 líneas de descripción y trabajo del formato se reparten para que la hoja no pase de una página */}
            {lineas(trabajo, Math.max(3, 10 - Math.max(2, descripcion.length)), 'formato-trabajo')}
            <Fila pt={7.95} />
            <Fila pt={18}>
              <td colSpan={5} style={encabezado}>REFACCIONES INSTALADAS</td>
              <td />
              <td colSpan={5} style={encabezado}>REFACCIONES REQUERIDAS</td>
              <td />
            </Fila>
            <Fila pt={16.05}>
              <td style={cajaTitulo}>CANT.</td><td colSpan={2} style={cajaTitulo}>No. DE PARTE</td><td colSpan={2} style={cajaTitulo}>DESCRIPCIÓN</td>
              <td />
              <td style={cajaTitulo}>CANT.</td><td colSpan={2} style={cajaTitulo}>No. DE PARTE</td><td colSpan={2} style={cajaTitulo}>DESCRIPCIÓN</td>
              <td />
            </Fila>
            {Array.from({ length: filasRefacciones }, (_, i) => {
              const a = instaladas[i];
              const b = requeridas[i];
              return (
                <Fila key={`ref-${i}`} pt={18}>
                  <td style={{ ...caja, textAlign: 'center' }} data-testid={a ? 'formato-instalada' : undefined}>{a ? cantidad(a.cantidad) : ''}</td>
                  <td colSpan={2} style={caja}>{a?.numeroParte ?? ''}</td>
                  <td colSpan={2} style={caja}>{a?.descripcion ?? ''}</td>
                  <td />
                  <td style={{ ...caja, textAlign: 'center' }} data-testid={b ? 'formato-requerida' : undefined}>{b ? cantidad(b.cantidad) : ''}</td>
                  <td colSpan={2} style={caja}>{b?.numeroParte ?? ''}</td>
                  <td colSpan={2} style={caja}>{b?.descripcion ?? ''}</td>
                  <td />
                </Fila>
              );
            })}
            <Fila pt={10.05} />
            <Fila pt={16.05}>
              <td colSpan={4} style={etiqueta}>TÉCNICO(S) INTER PRICE LOGÍSTICA :</td>
              <td colSpan={8} style={valor} data-testid="formato-tecnicos">{tecnicos.join(', ')}</td>
            </Fila>
            <Fila pt={10.05} />
            <Fila pt={16.05}>
              <td colSpan={4} style={{ fontWeight: 700, fontSize: 9.5, textAlign: 'center' }}>REALIZÓ EL TRABAJO</td>
              <td colSpan={4} style={{ fontWeight: 700, fontSize: 9.5, textAlign: 'center' }}>REVISÓ EL TRABAJO</td>
              <td colSpan={4} style={{ fontWeight: 700, fontSize: 9.5, textAlign: 'center' }}>USUARIO / CLIENTE</td>
            </Fila>
            <tr style={{ height: Math.round(34.05 * PT) + 8 }} data-testid="formato-recibido">
              <td colSpan={4} style={{ textAlign: 'center', verticalAlign: 'bottom', fontSize: 10, padding: '0 6px 2px' }}>{e?.tecnico ?? ''}</td>
              <td colSpan={4} style={{ textAlign: 'center', verticalAlign: 'bottom', fontSize: 10, padding: '0 6px 2px' }}>{e?.encargado ?? ''}</td>
              <td colSpan={4} style={{ textAlign: 'center', verticalAlign: 'bottom', fontSize: 10, padding: '0 6px 2px' }} data-testid="formato-lider-firma">
                <div style={{ fontSize: 8, fontWeight: 700 }}>RECIBIDO</div>
                {recibido}
              </td>
            </tr>
            <Fila pt={16.05}>
              <td colSpan={4} style={{ borderTop: '1px solid #000', fontSize: 7.5, textAlign: 'center', verticalAlign: 'top' }}>NOMBRE Y FIRMA</td>
              <td colSpan={4} style={{ borderTop: '1px solid #000', fontSize: 7.5, textAlign: 'center', verticalAlign: 'top' }}>NOMBRE Y FIRMA</td>
              <td colSpan={4} style={{ borderTop: '1px solid #000', fontSize: 7.5, textAlign: 'center', verticalAlign: 'top' }}>NOMBRE · FECHA Y HORA DE APROBACIÓN</td>
            </Fila>
            <Fila pt={10.05} />
            <Fila pt={16.05}><td colSpan={5} style={{ fontWeight: 700, fontSize: 9.5 }}>Inter Price Logística</td><td colSpan={7} /></Fila>
            <Fila pt={16.05}><td colSpan={5} style={{ fontSize: 9 }}>Carretera Federal 57 km 138 + 950</td><td colSpan={7} /></Fila>
            <Fila pt={16.05}><td colSpan={5} style={{ fontSize: 9 }}>Del. La Pila, San Luis Potosí, S.L.P.</td><td colSpan={7} /></Fila>
            <Fila pt={16.05}>
              <td colSpan={5} style={{ fontSize: 9 }}>C.P. 78422</td><td colSpan={3} />
              <td colSpan={4} style={{ fontSize: 10, textAlign: 'center' }}>http://interpricelogistica.com/</td>
            </Fila>
            <Fila pt={16.05}>
              <td colSpan={3} style={{ fontSize: 7.5 }}>VES-FMT-12&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Rev.00</td><td colSpan={4} />
              <td colSpan={5} style={{ fontSize: 7, textAlign: 'right', color: '#555' }}>Impreso desde la plataforma de mantenimiento · {formatDateTime(new Date().toISOString())}</td>
            </Fila>
          </tbody>
        </table>

        {(anexoFallas.length > 0 || anexoActividades.length > 0) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, breakBefore: 'page', marginTop: 24 }} data-testid="formato-anexo">
            <div style={{ ...encabezado, padding: '4px 0' }}>ANEXO:&nbsp;&nbsp;EVIDENCIA&nbsp;&nbsp;FOTOGRÁFICA · {flujo.ordenFolio}</div>
            {anexoFallas.map((f) => (
              <div key={`f-${f.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 4, breakInside: 'avoid', fontSize: 11 }}>
                <p style={{ margin: 0, fontWeight: 700 }}>Falla: {f.categoria} · {f.esOtro ? `Otro: ${f.componente}` : f.componente} · {f.tipoFalla}</p>
                <FotosAnexo fotos={f.fotos ?? []} />
              </div>
            ))}
            {anexoActividades.map((a) => (
              <div key={`a-${a.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 4, breakInside: 'avoid', fontSize: 11 }}>
                <p style={{ margin: 0, fontWeight: 700 }}>Actividad {a.numero} {a.descripcion}{a.observacion ? ` — ${a.observacion}` : ''}</p>
                <FotosAnexo fotos={a.fotos ?? []} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
