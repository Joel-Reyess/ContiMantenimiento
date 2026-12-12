-- =============================================================================
-- Flujo de equipos eléctricos — VERSIÓN 2 del cliente (04-dic-2026, EQE-21 a EQE-32).
-- Va DESPUÉS de 25_flujo_electrico_version_final.sql y ANTES de publicar la API nueva. Idempotente.
-- Haz un respaldo de la base antes de correrlo.
--
-- Agrega:
--   * OrdenesTrabajo: aprobación de la entrega por el Administrador en lugar del Líder (con motivo), paso a
--     En validación, aprobación final del correctivo con pieza, rechazo definitivo del preventivo, garantía,
--     autorización del preventivo anticipado/adicional y recordatorio de ítems observados.
--   * PreventivoResultados: salida del Mal estado (Reparación menor / Requiere reparación) y validación del
--     Administrador por ítem (Pendiente, Aprobado u Observado) con la respuesta del taller.
--   * EvidenciasFotograficas: foto del antes / después ligada a una falla del diagnóstico o a una actividad del
--     checklist preventivo.
--   * Empresas.EncargadoTallerId: técnico marcado como Encargado del taller.
--   * Consumibles: propietario (empresa) y destino (Contenedor / Electrico) del inventario.
--   * RegistrosPago: flujo, área y línea de póliza (filtros de Control de Pagos).
--   * Tablas nuevas: RefaccionesOrden, DocumentosOrden, Polizas, PolizaAreas, MovimientosPoliza,
--     SolicitudesPreventivo.
--   * Configuración: Electrico.DiasGarantia (30 días; el Administrador lo cambia en Configuración).
--
-- Ajustes de datos (órdenes eléctricas abiertas al publicar):
--   * Las que esperaban la firma del Líder quedan «Por aprobar entrega» (el Líder la aprueba desde su cuenta).
--   * Correctivos ya liberados que solo esperaban el documento firmado: se cierran (el equipo ya estaba operativo).
--   * Preventivos ya liberados que solo esperaban el documento: pasan a En validación del Administrador.
--   * Control de Pagos: las órdenes de pago existentes quedan marcadas con el flujo de su orden.
-- =============================================================================
SET NOCOUNT ON;
SET XACT_ABORT ON;

-- ----- Columnas nuevas -----
IF COL_LENGTH('dbo.OrdenesTrabajo', 'AprobadaPorAdmin') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD AprobadaPorAdmin bit NOT NULL CONSTRAINT DF_OrdenesTrabajo_AprobadaPorAdmin DEFAULT 0;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'MotivoAprobacionAdmin') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD MotivoAprobacionAdmin nvarchar(500) NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'FechaEnValidacion') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD FechaEnValidacion datetime2 NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'FechaAprobacionFinal') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD FechaAprobacionFinal datetime2 NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'AprobacionFinalPorId') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD AprobacionFinalPorId int NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'FechaRechazoDefinitivo') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD FechaRechazoDefinitivo datetime2 NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'MotivoRechazoDefinitivo') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD MotivoRechazoDefinitivo nvarchar(500) NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'FechaGarantia') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD FechaGarantia datetime2 NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'GarantiaPorId') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD GarantiaPorId int NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'NotaGarantia') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD NotaGarantia nvarchar(300) NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'SolicitudPreventivoId') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD SolicitudPreventivoId int NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'UltimoAvisoValidacion') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD UltimoAvisoValidacion datetime2 NULL;

IF COL_LENGTH('dbo.PreventivoResultados', 'Salida') IS NULL
    ALTER TABLE dbo.PreventivoResultados ADD Salida nvarchar(20) NULL;
IF COL_LENGTH('dbo.PreventivoResultados', 'EstadoValidacion') IS NULL
    ALTER TABLE dbo.PreventivoResultados ADD EstadoValidacion nvarchar(20) NULL;
IF COL_LENGTH('dbo.PreventivoResultados', 'ObservacionValidacion') IS NULL
    ALTER TABLE dbo.PreventivoResultados ADD ObservacionValidacion nvarchar(500) NULL;
IF COL_LENGTH('dbo.PreventivoResultados', 'FechaValidacion') IS NULL
    ALTER TABLE dbo.PreventivoResultados ADD FechaValidacion datetime2 NULL;
IF COL_LENGTH('dbo.PreventivoResultados', 'RespuestaTaller') IS NULL
    ALTER TABLE dbo.PreventivoResultados ADD RespuestaTaller nvarchar(500) NULL;
IF COL_LENGTH('dbo.PreventivoResultados', 'FechaRespuesta') IS NULL
    ALTER TABLE dbo.PreventivoResultados ADD FechaRespuesta datetime2 NULL;

IF COL_LENGTH('dbo.EvidenciasFotograficas', 'DiagnosticoFallaId') IS NULL
    ALTER TABLE dbo.EvidenciasFotograficas ADD DiagnosticoFallaId int NULL;
IF COL_LENGTH('dbo.EvidenciasFotograficas', 'PreventivoResultadoId') IS NULL
    ALTER TABLE dbo.EvidenciasFotograficas ADD PreventivoResultadoId int NULL;
IF COL_LENGTH('dbo.EvidenciasFotograficas', 'Momento') IS NULL
    ALTER TABLE dbo.EvidenciasFotograficas ADD Momento nvarchar(10) NULL;
IF COL_LENGTH('dbo.EvidenciasFotograficas', 'SubidoPorNombre') IS NULL
    ALTER TABLE dbo.EvidenciasFotograficas ADD SubidoPorNombre nvarchar(150) NULL;

IF COL_LENGTH('dbo.Empresas', 'EncargadoTallerId') IS NULL
    ALTER TABLE dbo.Empresas ADD EncargadoTallerId int NULL;

IF COL_LENGTH('dbo.Consumibles', 'PropietarioEmpresaId') IS NULL
    ALTER TABLE dbo.Consumibles ADD PropietarioEmpresaId int NULL;
IF COL_LENGTH('dbo.Consumibles', 'Destino') IS NULL
    ALTER TABLE dbo.Consumibles ADD Destino nvarchar(20) NULL;

IF COL_LENGTH('dbo.RegistrosPago', 'Flujo') IS NULL
    ALTER TABLE dbo.RegistrosPago ADD Flujo nvarchar(20) NULL;
IF COL_LENGTH('dbo.RegistrosPago', 'AreaId') IS NULL
    ALTER TABLE dbo.RegistrosPago ADD AreaId int NULL;
IF COL_LENGTH('dbo.RegistrosPago', 'PolizaAreaId') IS NULL
    ALTER TABLE dbo.RegistrosPago ADD PolizaAreaId int NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_EvidenciasFotograficas_DiagnosticoFallaId')
    CREATE INDEX IX_EvidenciasFotograficas_DiagnosticoFallaId ON dbo.EvidenciasFotograficas (DiagnosticoFallaId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_EvidenciasFotograficas_PreventivoResultadoId')
    CREATE INDEX IX_EvidenciasFotograficas_PreventivoResultadoId ON dbo.EvidenciasFotograficas (PreventivoResultadoId);
GO

-- ----- Tablas nuevas -----
IF OBJECT_ID('dbo.RefaccionesOrden') IS NULL
BEGIN
    CREATE TABLE dbo.RefaccionesOrden (
        Id                     int IDENTITY(1,1) NOT NULL CONSTRAINT PK_RefaccionesOrden PRIMARY KEY,
        OrdenTrabajoId         int NOT NULL CONSTRAINT FK_RefaccionesOrden_OrdenesTrabajo REFERENCES dbo.OrdenesTrabajo (Id) ON DELETE CASCADE,
        Pieza                  nvarchar(200) NOT NULL,
        NumeroParte            nvarchar(100) NULL,
        Cantidad               decimal(12,2) NOT NULL,
        Motivo                 nvarchar(500) NULL,
        Estado                 nvarchar(30) NOT NULL,
        FechaEstimadaLlegada   datetime2 NULL,
        MotivoRechazo          nvarchar(500) NULL,
        ConsumibleId           int NULL,
        CantidadRecibida       decimal(12,2) NOT NULL CONSTRAINT DF_RefaccionesOrden_CantidadRecibida DEFAULT 0,
        SolicitadoPorId        int NULL,
        SolicitadoPorNombre    nvarchar(150) NULL,
        FechaSolicitud         datetime2 NOT NULL CONSTRAINT DF_RefaccionesOrden_FechaSolicitud DEFAULT SYSUTCDATETIME(),
        FechaCotizacion        datetime2 NULL,
        FechaOrdenCompra       datetime2 NULL,
        FechaPiezaRecibida     datetime2 NULL,
        FechaEntradaInventario datetime2 NULL,
        FechaCancelacion       datetime2 NULL,
        UltimoRecordatorio     datetime2 NULL
    );
    CREATE INDEX IX_RefaccionesOrden_OrdenTrabajoId ON dbo.RefaccionesOrden (OrdenTrabajoId);
    PRINT 'Tabla RefaccionesOrden creada.';
END
GO

IF OBJECT_ID('dbo.DocumentosOrden') IS NULL
BEGIN
    CREATE TABLE dbo.DocumentosOrden (
        Id               int IDENTITY(1,1) NOT NULL CONSTRAINT PK_DocumentosOrden PRIMARY KEY,
        OrdenTrabajoId   int NOT NULL CONSTRAINT FK_DocumentosOrden_OrdenesTrabajo REFERENCES dbo.OrdenesTrabajo (Id) ON DELETE CASCADE,
        RefaccionOrdenId int NULL,
        Tipo             nvarchar(30)  NOT NULL,
        Url              nvarchar(500) NOT NULL,
        NombreArchivo    nvarchar(200) NOT NULL,
        TipoContenido    nvarchar(100) NULL,
        Tamano           bigint NOT NULL CONSTRAINT DF_DocumentosOrden_Tamano DEFAULT 0,
        SubidoPorId      int NULL,
        SubidoPorNombre  nvarchar(150) NULL,
        Fecha            datetime2 NOT NULL CONSTRAINT DF_DocumentosOrden_Fecha DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX IX_DocumentosOrden_OrdenTrabajoId ON dbo.DocumentosOrden (OrdenTrabajoId);
    PRINT 'Tabla DocumentosOrden creada.';
END
GO

IF OBJECT_ID('dbo.Polizas') IS NULL
BEGIN
    CREATE TABLE dbo.Polizas (
        Id                      int IDENTITY(1,1) NOT NULL CONSTRAINT PK_Polizas PRIMARY KEY,
        EmpresaId               int NOT NULL CONSTRAINT FK_Polizas_Empresas REFERENCES dbo.Empresas (Id),
        Tipo                    nvarchar(20) NOT NULL,
        Anio                    int NOT NULL,
        FechaInicio             datetime2 NOT NULL,
        FechaFin                datetime2 NOT NULL,
        DocumentoUrl            nvarchar(500) NULL,
        DocumentoNombre         nvarchar(200) NULL,
        Notas                   nvarchar(500) NULL,
        Activa                  bit NOT NULL CONSTRAINT DF_Polizas_Activa DEFAULT 1,
        UltimoAvisoVencimiento  int NULL,
        CreadoPorId             int NULL,
        CreadoPorNombre         nvarchar(150) NULL,
        CreatedAt               datetime2 NOT NULL CONSTRAINT DF_Polizas_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt               datetime2 NULL
    );
    CREATE INDEX IX_Polizas_EmpresaId_Tipo_FechaInicio ON dbo.Polizas (EmpresaId, Tipo, FechaInicio);
    PRINT 'Tabla Polizas creada.';
END
GO

IF OBJECT_ID('dbo.PolizaAreas') IS NULL
BEGIN
    CREATE TABLE dbo.PolizaAreas (
        Id                int IDENTITY(1,1) NOT NULL CONSTRAINT PK_PolizaAreas PRIMARY KEY,
        PolizaId          int NOT NULL CONSTRAINT FK_PolizaAreas_Polizas REFERENCES dbo.Polizas (Id) ON DELETE CASCADE,
        AreaId            int NOT NULL CONSTRAINT FK_PolizaAreas_Areas REFERENCES dbo.Areas (Id),
        MontoAnual        decimal(18,4) NOT NULL,
        EquiposCubiertos  int NOT NULL CONSTRAINT DF_PolizaAreas_EquiposCubiertos DEFAULT 0,
        UltimoAvisoSaldo  nvarchar(20) NULL
    );
    CREATE UNIQUE INDEX IX_PolizaAreas_PolizaId_AreaId ON dbo.PolizaAreas (PolizaId, AreaId);
    PRINT 'Tabla PolizaAreas creada.';
END
GO

IF OBJECT_ID('dbo.MovimientosPoliza') IS NULL
BEGIN
    CREATE TABLE dbo.MovimientosPoliza (
        Id               int IDENTITY(1,1) NOT NULL CONSTRAINT PK_MovimientosPoliza PRIMARY KEY,
        PolizaAreaId     int NOT NULL,
        PolizaId         int NOT NULL,
        EmpresaId        int NOT NULL,
        AreaId           int NOT NULL,
        Tipo             nvarchar(20) NOT NULL,
        Monto            decimal(18,4) NOT NULL,
        SaldoResultante  decimal(18,4) NOT NULL,
        RegistroPagoId   int NULL,
        FolioPago        nvarchar(30) NULL,
        OrdenTrabajoId   int NULL,
        FolioOrden       nvarchar(30) NULL,
        VehiculoId       int NULL,
        VehiculoCodigo   nvarchar(60) NULL,
        Motivo           nvarchar(500) NULL,
        UsuarioId        int NULL,
        NombreUsuario    nvarchar(150) NULL,
        Fecha            datetime2 NOT NULL CONSTRAINT DF_MovimientosPoliza_Fecha DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX IX_MovimientosPoliza_PolizaAreaId_Fecha ON dbo.MovimientosPoliza (PolizaAreaId, Fecha);
    CREATE INDEX IX_MovimientosPoliza_RegistroPagoId ON dbo.MovimientosPoliza (RegistroPagoId);
    PRINT 'Tabla MovimientosPoliza creada.';
END
GO

IF OBJECT_ID('dbo.SolicitudesPreventivo') IS NULL
BEGIN
    CREATE TABLE dbo.SolicitudesPreventivo (
        Id                   int IDENTITY(1,1) NOT NULL CONSTRAINT PK_SolicitudesPreventivo PRIMARY KEY,
        VehiculoId           int NOT NULL CONSTRAINT FK_SolicitudesPreventivo_Vehiculos REFERENCES dbo.Vehiculos (Id) ON DELETE CASCADE,
        Tipo                 nvarchar(20)  NOT NULL,
        Motivo               nvarchar(500) NOT NULL,
        Horometro            decimal(18,2) NULL,
        Estado               nvarchar(20)  NOT NULL,
        SolicitadoPorId      int NULL,
        SolicitadoPorNombre  nvarchar(150) NULL,
        FechaSolicitud       datetime2 NOT NULL CONSTRAINT DF_SolicitudesPreventivo_FechaSolicitud DEFAULT SYSUTCDATETIME(),
        ResueltaPorId        int NULL,
        ResueltaPorNombre    nvarchar(150) NULL,
        FechaResolucion      datetime2 NULL,
        MotivoRechazo        nvarchar(500) NULL,
        OrdenTrabajoId       int NULL
    );
    CREATE INDEX IX_SolicitudesPreventivo_VehiculoId_Estado ON dbo.SolicitudesPreventivo (VehiculoId, Estado);
    PRINT 'Tabla SolicitudesPreventivo creada.';
END
GO

-- ----- Configuración -----
IF NOT EXISTS (SELECT 1 FROM dbo.ConfiguracionSistema WHERE Clave = 'Electrico.DiasGarantia')
    INSERT INTO dbo.ConfiguracionSistema (Clave, Valor, Descripcion, TipoDato, UpdatedAt)
    VALUES ('Electrico.DiasGarantia', '30', N'Equipos eléctricos: días de garantía de una reparación', 'int', SYSUTCDATETIME());
GO

-- ----- Ajustes de datos -----
-- Control de Pagos: flujo de las órdenes de pago existentes
UPDATE p SET p.Flujo = CASE WHEN o.Flujo = 'Electrico' THEN 'Electrico' ELSE 'Contenedor' END
FROM dbo.RegistrosPago p JOIN dbo.OrdenesTrabajo o ON o.Id = p.OrdenTrabajoId
WHERE p.Flujo IS NULL;

-- Correctivos eléctricos ya liberados que solo esperaban el documento firmado: se cierran (Estado 7 = Validada)
UPDATE o SET
    o.Estado = 7,
    o.FechaValidacion = ISNULL(o.FechaValidacion, SYSUTCDATETIME()),
    o.ValidadoPorId = ISNULL(o.ValidadoPorId, o.AprobacionEntregaPorId),
    o.UpdatedAt = SYSUTCDATETIME()
FROM dbo.OrdenesTrabajo o
WHERE o.Flujo = 'Electrico' AND o.TipoMantenimiento <> 'Preventivo'
  AND o.FechaAprobacionEntrega IS NOT NULL AND o.Estado NOT IN (6, 7, 8);
PRINT CONCAT('Correctivos eléctricos liberados cerrados: ', @@ROWCOUNT);

-- Preventivos eléctricos ya liberados que solo esperaban el documento: pasan a En validación del Administrador
UPDATE o SET o.FechaEnValidacion = ISNULL(o.FechaEnValidacion, o.FechaAprobacionEntrega), o.UpdatedAt = SYSUTCDATETIME()
FROM dbo.OrdenesTrabajo o
WHERE o.Flujo = 'Electrico' AND o.TipoMantenimiento = 'Preventivo'
  AND o.FechaAprobacionEntrega IS NOT NULL AND o.FechaEnValidacion IS NULL AND o.Estado NOT IN (6, 7, 8);
PRINT CONCAT('Preventivos eléctricos a En validación: ', @@ROWCOUNT);

-- Ítems en Mal estado de los preventivos abiertos con el checklist ya terminado (en validación, por firmar / por aprobar
-- entrega, o terminados sin trasladar): quedan pendientes de validar y su salida se toma como reparación menor
UPDATE r SET r.EstadoValidacion = 'Pendiente', r.Salida = ISNULL(r.Salida, 'ReparacionMenor')
FROM dbo.PreventivoResultados r JOIN dbo.OrdenesTrabajo o ON o.Id = r.OrdenTrabajoId
WHERE o.Flujo = 'Electrico' AND o.TipoMantenimiento = 'Preventivo' AND o.Estado NOT IN (6, 7, 8)
  AND (o.FechaEnValidacion IS NOT NULL OR o.FechaTrasladoArea IS NOT NULL OR o.Estado = 5)
  AND r.Resultado = 'Malo' AND r.EstadoValidacion IS NULL;
PRINT CONCAT('Ítems en mal estado pendientes de validar: ', @@ROWCOUNT);
GO

PRINT 'Script 26 (flujo eléctrico versión 2) aplicado.';
