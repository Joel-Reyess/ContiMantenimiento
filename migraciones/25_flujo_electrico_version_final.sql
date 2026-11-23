-- =============================================================================
-- Flujo de equipos eléctricos — VERSIÓN FINAL del cliente (22-nov-2026, EQE-01 a EQE-16).
-- Va DESPUÉS de 24_flujo_equipos_electricos.sql y ANTES de publicar la API nueva. Idempotente. Haz un respaldo antes.
--
-- Agrega:
--   * ReportesFalla.TipoReporte: síntoma al reportar (Código/error, No prende, No avanza…).
--   * OrdenesTrabajo: FechaFinReparacion (paso a pruebas), Líder que firmó el documento físico (lo registra el
--     técnico al liberar el equipo) y reclasificación de preventivo a correctivo (fecha y motivo).
--   * Vehiculos.FechaUltimoPreventivo: fecha del último preventivo (la carga por Excel puede traerla).
--   * CatalogoFallas: catálogo administrable (tipos de reporte, categorías, componentes por tipo de equipo y tipos de
--     falla) con la carga inicial del Anexo del documento.
--   * DiagnosticoFallas: diagnóstico estructurado de cada orden correctiva (una o más fallas).
--
-- Ajustes de datos:
--   * Las actividades de los checklists preventivos pierden el punto final (como en el Anexo de la versión final).
--   * FechaUltimoPreventivo se llena con el último preventivo completado de cada equipo.
--   * Las órdenes eléctricas que ya tenían la entrega aprobada por el Líder quedan como "firma registrada y equipo
--     liberado": el equipo pasa a Operativo y solo falta subir el documento firmado.
-- =============================================================================
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF COL_LENGTH('dbo.ReportesFalla', 'TipoReporte') IS NULL
    ALTER TABLE dbo.ReportesFalla ADD TipoReporte nvarchar(60) NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'FechaFinReparacion') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD FechaFinReparacion datetime2 NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'LiderFirmaId') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD LiderFirmaId int NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'NombreLiderFirma') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD NombreLiderFirma nvarchar(150) NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'FechaReclasificacion') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD FechaReclasificacion datetime2 NULL;
IF COL_LENGTH('dbo.OrdenesTrabajo', 'MotivoReclasificacion') IS NULL
    ALTER TABLE dbo.OrdenesTrabajo ADD MotivoReclasificacion nvarchar(500) NULL;
IF COL_LENGTH('dbo.Vehiculos', 'FechaUltimoPreventivo') IS NULL
    ALTER TABLE dbo.Vehiculos ADD FechaUltimoPreventivo datetime2 NULL;
GO

IF OBJECT_ID('dbo.CatalogoFallas') IS NULL
BEGIN
    CREATE TABLE dbo.CatalogoFallas (
        Id              int IDENTITY(1,1) NOT NULL CONSTRAINT PK_CatalogoFallas PRIMARY KEY,
        Lista           nvarchar(20)  NOT NULL,
        TipoVehiculoId  int NULL CONSTRAINT FK_CatalogoFallas_TiposVehiculo REFERENCES dbo.TiposVehiculo (Id) ON DELETE CASCADE,
        Categoria       nvarchar(60)  NULL,
        Nombre          nvarchar(150) NOT NULL,
        Orden           int NOT NULL CONSTRAINT DF_CatalogoFallas_Orden DEFAULT 0,
        Activo          bit NOT NULL CONSTRAINT DF_CatalogoFallas_Activo DEFAULT 1,
        CreatedAt       datetime2 NOT NULL CONSTRAINT DF_CatalogoFallas_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt       datetime2 NULL
    );
    CREATE INDEX IX_CatalogoFallas_Lista ON dbo.CatalogoFallas (Lista, TipoVehiculoId, Categoria);
    PRINT 'Tabla CatalogoFallas creada.';
END
GO

IF OBJECT_ID('dbo.DiagnosticoFallas') IS NULL
BEGIN
    CREATE TABLE dbo.DiagnosticoFallas (
        Id                    int IDENTITY(1,1) NOT NULL CONSTRAINT PK_DiagnosticoFallas PRIMARY KEY,
        OrdenTrabajoId        int NOT NULL CONSTRAINT FK_DiagnosticoFallas_OrdenesTrabajo REFERENCES dbo.OrdenesTrabajo (Id) ON DELETE CASCADE,
        Categoria             nvarchar(60)  NOT NULL,
        ComponenteId          int NULL,
        Componente            nvarchar(150) NOT NULL,
        TipoFalla             nvarchar(60)  NOT NULL,
        EsOtro                bit NOT NULL CONSTRAINT DF_DiagnosticoFallas_EsOtro DEFAULT 0,
        Observacion           nvarchar(500) NULL,
        Resuelta              bit NOT NULL CONSTRAINT DF_DiagnosticoFallas_Resuelta DEFAULT 0,
        FechaResuelta         datetime2 NULL,
        ObservacionResolucion nvarchar(500) NULL,
        OtroRevisado          bit NOT NULL CONSTRAINT DF_DiagnosticoFallas_OtroRevisado DEFAULT 0,
        RegistradaPorId       int NULL,
        RegistradaPorNombre   nvarchar(150) NULL,
        Fecha                 datetime2 NOT NULL CONSTRAINT DF_DiagnosticoFallas_Fecha DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX IX_DiagnosticoFallas_Orden ON dbo.DiagnosticoFallas (OrdenTrabajoId);
    PRINT 'Tabla DiagnosticoFallas creada.';
END
GO

-- ----- Carga inicial del catálogo (solo si está vacío) -------------------------------
IF NOT EXISTS (SELECT 1 FROM dbo.CatalogoFallas)
BEGIN
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoReporte', N'Código/error', 1);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoReporte', N'No prende', 2);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoReporte', N'No avanza', 3);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoReporte', N'No realiza ninguna función', 4);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoReporte', N'Alarmado', 5);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'Categoria', N'Eléctricas', 1);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'Categoria', N'Mecánicas', 2);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'Categoria', N'Hidráulicas', 3);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'Categoria', N'Programación', 4);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'Categoria', N'Daños', 5);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoFalla', N'Falso contacto', 1);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoFalla', N'Corto', 2);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoFalla', N'Daño', 3);
    INSERT INTO dbo.CatalogoFallas (Lista, Nombre, Orden) VALUES (N'TipoFalla', N'Desgaste', 4);
    -- Componentes: montacargas (123)
    INSERT INTO dbo.CatalogoFallas (Lista, TipoVehiculoId, Categoria, Nombre, Orden)
    SELECT N'Componente', t.Id, x.Categoria, x.Nombre, x.Orden
    FROM dbo.TiposVehiculo t CROSS JOIN (VALUES
        (N'Eléctricas', N'Alarma de reversa', 1),
        (N'Eléctricas', N'Arnés', 2),
        (N'Eléctricas', N'Batería', 3),
        (N'Eléctricas', N'Borne', 4),
        (N'Eléctricas', N'Botón de freno', 5),
        (N'Eléctricas', N'Botones', 6),
        (N'Eléctricas', N'Cables', 7),
        (N'Eléctricas', N'Claxon', 8),
        (N'Eléctricas', N'Computadora/módulo principal', 9),
        (N'Eléctricas', N'Conector', 10),
        (N'Eléctricas', N'Contactor', 11),
        (N'Eléctricas', N'Controlador', 12),
        (N'Eléctricas', N'Convertidor', 13),
        (N'Eléctricas', N'Fusible', 14),
        (N'Eléctricas', N'Lector de tarjetas', 15),
        (N'Eléctricas', N'Luces azules', 16),
        (N'Eléctricas', N'Luces de trabajo', 17),
        (N'Eléctricas', N'Luces rojas laterales', 18),
        (N'Eléctricas', N'Luz de reversa', 19),
        (N'Eléctricas', N'Luz de tráfico', 20),
        (N'Eléctricas', N'Luz roja de arco', 21),
        (N'Eléctricas', N'Módulo de fusibles', 22),
        (N'Eléctricas', N'Motor', 23),
        (N'Eléctricas', N'Palanca', 24),
        (N'Eléctricas', N'Paro de emergencia', 25),
        (N'Eléctricas', N'Potenciómetro', 26),
        (N'Eléctricas', N'Pulsador/switch de encendido', 27),
        (N'Eléctricas', N'Relevador', 28),
        (N'Eléctricas', N'Selector de marcha', 29),
        (N'Eléctricas', N'Sensor de asiento', 30),
        (N'Eléctricas', N'Sensor de cinturón de seguridad', 31),
        (N'Eléctricas', N'Sensores', 32),
        (N'Eléctricas', N'Torreta', 33),
        (N'Eléctricas', N'Ventilador', 34),
        (N'Mecánicas', N'Asiento', 1),
        (N'Mecánicas', N'Balero', 2),
        (N'Mecánicas', N'Banda/cadena antiestática', 3),
        (N'Mecánicas', N'Bisagra', 4),
        (N'Mecánicas', N'Cadenas', 5),
        (N'Mecánicas', N'Carro portahorquillas', 6),
        (N'Mecánicas', N'Chapa', 7),
        (N'Mecánicas', N'Chasis', 8),
        (N'Mecánicas', N'Contrapeso', 9),
        (N'Mecánicas', N'Deslizadores', 10),
        (N'Mecánicas', N'Eje de dirección', 11),
        (N'Mecánicas', N'Engrane', 12),
        (N'Mecánicas', N'Espejo', 13),
        (N'Mecánicas', N'Extintor/base de extintor', 14),
        (N'Mecánicas', N'Goma/sello', 15),
        (N'Mecánicas', N'Guarda', 16),
        (N'Mecánicas', N'Horquillas', 17),
        (N'Mecánicas', N'Llantas', 18),
        (N'Mecánicas', N'Mangueras', 19),
        (N'Mecánicas', N'Mástil', 20),
        (N'Mecánicas', N'Palanca', 21),
        (N'Mecánicas', N'Pedal', 22),
        (N'Mecánicas', N'Perno', 23),
        (N'Mecánicas', N'Poleas', 24),
        (N'Mecánicas', N'Puerta', 25),
        (N'Mecánicas', N'Resorte', 26),
        (N'Mecánicas', N'Respaldo de carga', 27),
        (N'Mecánicas', N'Rines', 28),
        (N'Mecánicas', N'Salpicadera', 29),
        (N'Mecánicas', N'Seguros de horquillas', 30),
        (N'Mecánicas', N'Tapa', 31),
        (N'Mecánicas', N'Tornillo', 32),
        (N'Mecánicas', N'Transmisión', 33),
        (N'Mecánicas', N'Volante', 34),
        (N'Hidráulicas', N'Aceite', 1),
        (N'Hidráulicas', N'Block de válvulas', 2),
        (N'Hidráulicas', N'Bomba', 3),
        (N'Hidráulicas', N'Cilindro hidráulico', 4),
        (N'Hidráulicas', N'Conexión', 5),
        (N'Hidráulicas', N'Filtro', 6),
        (N'Hidráulicas', N'Mangueras', 7),
        (N'Hidráulicas', N'Motor de bomba', 8),
        (N'Hidráulicas', N'Presurizador', 9),
        (N'Hidráulicas', N'Sellos/empaques/o-ring', 10),
        (N'Hidráulicas', N'Sensor', 11),
        (N'Hidráulicas', N'Tanque', 12),
        (N'Hidráulicas', N'Tubo', 13),
        (N'Programación', N'Actualización de software', 1),
        (N'Programación', N'Ajuste de freno regenerativo', 2),
        (N'Programación', N'Ajuste de parámetros', 3),
        (N'Programación', N'Aprendizaje/teaching', 4),
        (N'Programación', N'Calibración de botón de freno', 5),
        (N'Programación', N'Calibración de acelerador', 6),
        (N'Programación', N'Calibración de ángulo de dirección', 7),
        (N'Programación', N'Calibración de pedal de freno', 8),
        (N'Programación', N'Calibración de sensores', 9),
        (N'Programación', N'Código/leyenda', 10),
        (N'Programación', N'Descarga de archivos', 11),
        (N'Programación', N'Flasheo', 12),
        (N'Programación', N'Inicialización', 13),
        (N'Programación', N'Programación de tarjetas', 14),
        (N'Programación', N'Sensibilidad de impacto', 15),
        (N'Programación', N'Sincronización', 16),
        (N'Programación', N'Velocidad', 17),
        (N'Daños', N'Asiento', 1),
        (N'Daños', N'Balero', 2),
        (N'Daños', N'Batería', 3),
        (N'Daños', N'Chapa', 4),
        (N'Daños', N'Cilindro hidráulico', 5),
        (N'Daños', N'Conector de batería', 6),
        (N'Daños', N'Eje de dirección', 7),
        (N'Daños', N'Extintor/base de extintor', 8),
        (N'Daños', N'Goma/sello', 9),
        (N'Daños', N'Horquillas', 10),
        (N'Daños', N'Jalón de arrastre', 11),
        (N'Daños', N'Llantas', 12),
        (N'Daños', N'Luces rojas laterales', 13),
        (N'Daños', N'Luz roja de arco', 14),
        (N'Daños', N'Mangueras', 15),
        (N'Daños', N'Palanca', 16),
        (N'Daños', N'Pantalla', 17),
        (N'Daños', N'Paro de emergencia', 18),
        (N'Daños', N'Puerta de compartimento de batería', 19),
        (N'Daños', N'Respaldo de carga', 20),
        (N'Daños', N'Rines', 21),
        (N'Daños', N'Sensor', 22),
        (N'Daños', N'Tapa delantera', 23),
        (N'Daños', N'Tapa trasera', 24),
        (N'Daños', N'Volante', 25)
    ) AS x (Categoria, Nombre, Orden)
    WHERE t.FlujoMantenimiento = 'Electrico' AND (t.Nombre LIKE '%montacarga%');
    -- Componentes: arrastre (93)
    INSERT INTO dbo.CatalogoFallas (Lista, TipoVehiculoId, Categoria, Nombre, Orden)
    SELECT N'Componente', t.Id, x.Categoria, x.Nombre, x.Orden
    FROM dbo.TiposVehiculo t CROSS JOIN (VALUES
        (N'Eléctricas', N'Alarma de reversa', 1),
        (N'Eléctricas', N'Arnés', 2),
        (N'Eléctricas', N'Batería', 3),
        (N'Eléctricas', N'Borne', 4),
        (N'Eléctricas', N'Botón de freno', 5),
        (N'Eléctricas', N'Botones', 6),
        (N'Eléctricas', N'Cables', 7),
        (N'Eléctricas', N'Claxon', 8),
        (N'Eléctricas', N'Computadora/módulo principal', 9),
        (N'Eléctricas', N'Conector', 10),
        (N'Eléctricas', N'Contactor', 11),
        (N'Eléctricas', N'Controlador', 12),
        (N'Eléctricas', N'Convertidor', 13),
        (N'Eléctricas', N'Fusible', 14),
        (N'Eléctricas', N'Lector de tarjetas', 15),
        (N'Eléctricas', N'Luces azules', 16),
        (N'Eléctricas', N'Luces de trabajo', 17),
        (N'Eléctricas', N'Módulo de fusibles', 18),
        (N'Eléctricas', N'Motor', 19),
        (N'Eléctricas', N'Palanca', 20),
        (N'Eléctricas', N'Paro de emergencia', 21),
        (N'Eléctricas', N'Potenciómetro', 22),
        (N'Eléctricas', N'Pulsador/switch de encendido', 23),
        (N'Eléctricas', N'Relevador', 24),
        (N'Eléctricas', N'Selector de marcha', 25),
        (N'Eléctricas', N'Sensor de cinturón de seguridad', 26),
        (N'Eléctricas', N'Sensor de presencia', 27),
        (N'Eléctricas', N'Sensores', 28),
        (N'Eléctricas', N'Torreta', 29),
        (N'Eléctricas', N'Ventilador', 30),
        (N'Mecánicas', N'Asiento', 1),
        (N'Mecánicas', N'Balero', 2),
        (N'Mecánicas', N'Banda/cadena antiestática', 3),
        (N'Mecánicas', N'Base de dirección', 4),
        (N'Mecánicas', N'Bisagra', 5),
        (N'Mecánicas', N'Cadena', 6),
        (N'Mecánicas', N'Chapa', 7),
        (N'Mecánicas', N'Chasis', 8),
        (N'Mecánicas', N'Chumacera', 9),
        (N'Mecánicas', N'Engrane', 10),
        (N'Mecánicas', N'Espejo', 11),
        (N'Mecánicas', N'Extintor/base de extintor', 12),
        (N'Mecánicas', N'Goma/sello', 13),
        (N'Mecánicas', N'Llantas', 14),
        (N'Mecánicas', N'Maneral de tirón', 15),
        (N'Mecánicas', N'Palanca', 16),
        (N'Mecánicas', N'Pedal', 17),
        (N'Mecánicas', N'Perno', 18),
        (N'Mecánicas', N'Puerta', 19),
        (N'Mecánicas', N'Resorte', 20),
        (N'Mecánicas', N'Rines', 21),
        (N'Mecánicas', N'Tapa', 22),
        (N'Mecánicas', N'Tirón de arrastre', 23),
        (N'Mecánicas', N'Tornillo', 24),
        (N'Mecánicas', N'Transeje', 25),
        (N'Mecánicas', N'Transmisión', 26),
        (N'Mecánicas', N'Tubo de base de torreta', 27),
        (N'Mecánicas', N'Volante', 28),
        (N'Programación', N'Actualización de software', 1),
        (N'Programación', N'Ajuste de freno regenerativo', 2),
        (N'Programación', N'Ajuste de parámetros', 3),
        (N'Programación', N'Aprendizaje/teaching', 4),
        (N'Programación', N'Calibración de acelerador', 5),
        (N'Programación', N'Calibración de ángulo de dirección', 6),
        (N'Programación', N'Calibración de sensores', 7),
        (N'Programación', N'Código/leyenda', 8),
        (N'Programación', N'Descarga de archivos', 9),
        (N'Programación', N'Flasheo', 10),
        (N'Programación', N'Inicialización', 11),
        (N'Programación', N'Programación de tarjetas', 12),
        (N'Programación', N'Sensibilidad de impacto', 13),
        (N'Programación', N'Sincronización', 14),
        (N'Programación', N'Velocidad', 15),
        (N'Daños', N'Asiento', 1),
        (N'Daños', N'Balero', 2),
        (N'Daños', N'Batería', 3),
        (N'Daños', N'Botones', 4),
        (N'Daños', N'Chapa', 5),
        (N'Daños', N'Conector de batería', 6),
        (N'Daños', N'Extintor/base de extintor', 7),
        (N'Daños', N'Goma/sello', 8),
        (N'Daños', N'Jalón de arrastre', 9),
        (N'Daños', N'Llantas', 10),
        (N'Daños', N'Palanca', 11),
        (N'Daños', N'Pantalla', 12),
        (N'Daños', N'Paro de emergencia', 13),
        (N'Daños', N'Puerta de compartimento de batería', 14),
        (N'Daños', N'Rines', 15),
        (N'Daños', N'Sensor', 16),
        (N'Daños', N'Tapa delantera', 17),
        (N'Daños', N'Tapa trasera', 18),
        (N'Daños', N'Transmisión', 19),
        (N'Daños', N'Volante', 20)
    ) AS x (Categoria, Nombre, Orden)
    WHERE t.FlujoMantenimiento = 'Electrico' AND (t.Nombre LIKE '%tugger%' OR t.Nombre LIKE '%arrastre%');
    -- Componentes: transpaleta (86)
    INSERT INTO dbo.CatalogoFallas (Lista, TipoVehiculoId, Categoria, Nombre, Orden)
    SELECT N'Componente', t.Id, x.Categoria, x.Nombre, x.Orden
    FROM dbo.TiposVehiculo t CROSS JOIN (VALUES
        (N'Eléctricas', N'Arnés', 1),
        (N'Eléctricas', N'Batería', 2),
        (N'Eléctricas', N'Borne', 3),
        (N'Eléctricas', N'Botones', 4),
        (N'Eléctricas', N'Cables', 5),
        (N'Eléctricas', N'Claxon', 6),
        (N'Eléctricas', N'Computadora/módulo principal', 7),
        (N'Eléctricas', N'Conector', 8),
        (N'Eléctricas', N'Contactor', 9),
        (N'Eléctricas', N'Controlador', 10),
        (N'Eléctricas', N'Convertidor', 11),
        (N'Eléctricas', N'Fusible', 12),
        (N'Eléctricas', N'Lector de tarjetas', 13),
        (N'Eléctricas', N'Módulo de fusibles', 14),
        (N'Eléctricas', N'Motor', 15),
        (N'Eléctricas', N'Palanca', 16),
        (N'Eléctricas', N'Paro de emergencia', 17),
        (N'Eléctricas', N'Potenciómetro', 18),
        (N'Eléctricas', N'Pulsador/switch de encendido', 19),
        (N'Eléctricas', N'Relevador', 20),
        (N'Eléctricas', N'Selector de marcha', 21),
        (N'Eléctricas', N'Sensor de presencia', 22),
        (N'Eléctricas', N'Sensores', 23),
        (N'Eléctricas', N'Ventilador', 24),
        (N'Mecánicas', N'Balero', 1),
        (N'Mecánicas', N'Banda/cadena antiestática', 2),
        (N'Mecánicas', N'Bisagra', 3),
        (N'Mecánicas', N'Chapa', 4),
        (N'Mecánicas', N'Chasis', 5),
        (N'Mecánicas', N'Engrane', 6),
        (N'Mecánicas', N'Extintor/base de extintor', 7),
        (N'Mecánicas', N'Goma/sello', 8),
        (N'Mecánicas', N'Horquillas', 9),
        (N'Mecánicas', N'Mangueras', 10),
        (N'Mecánicas', N'Masa', 11),
        (N'Mecánicas', N'Perno', 12),
        (N'Mecánicas', N'Piso', 13),
        (N'Mecánicas', N'Resorte', 14),
        (N'Mecánicas', N'Rueda de carga', 15),
        (N'Mecánicas', N'Rueda estabilizadora', 16),
        (N'Mecánicas', N'Rueda motriz', 17),
        (N'Mecánicas', N'Tapa', 18),
        (N'Mecánicas', N'Tornillo', 19),
        (N'Mecánicas', N'Transmisión', 20),
        (N'Mecánicas', N'Volante', 21),
        (N'Hidráulicas', N'Aceite', 1),
        (N'Hidráulicas', N'Block de válvulas', 2),
        (N'Hidráulicas', N'Bomba', 3),
        (N'Hidráulicas', N'Cilindro hidráulico', 4),
        (N'Hidráulicas', N'Conexión', 5),
        (N'Hidráulicas', N'Filtro', 6),
        (N'Hidráulicas', N'Mangueras', 7),
        (N'Hidráulicas', N'Motor de bomba', 8),
        (N'Hidráulicas', N'Sellos/empaques/o-ring', 9),
        (N'Hidráulicas', N'Sensor', 10),
        (N'Hidráulicas', N'Tanque', 11),
        (N'Hidráulicas', N'Tubo', 12),
        (N'Programación', N'Actualización de software', 1),
        (N'Programación', N'Ajuste de parámetros', 2),
        (N'Programación', N'Aprendizaje/teaching', 3),
        (N'Programación', N'Calibración de acelerador', 4),
        (N'Programación', N'Calibración de ángulo de dirección', 5),
        (N'Programación', N'Calibración de sensores', 6),
        (N'Programación', N'Descarga de archivos', 7),
        (N'Programación', N'Flasheo', 8),
        (N'Programación', N'Inicialización', 9),
        (N'Programación', N'Programación de tarjetas', 10),
        (N'Programación', N'Sensibilidad de impacto', 11),
        (N'Programación', N'Sincronización', 12),
        (N'Programación', N'Velocidad', 13),
        (N'Daños', N'Balero', 1),
        (N'Daños', N'Batería', 2),
        (N'Daños', N'Chapa', 3),
        (N'Daños', N'Cilindro hidráulico', 4),
        (N'Daños', N'Conector de batería', 5),
        (N'Daños', N'Extintor/base de extintor', 6),
        (N'Daños', N'Horquillas', 7),
        (N'Daños', N'Mangueras', 8),
        (N'Daños', N'Masa', 9),
        (N'Daños', N'Pantalla', 10),
        (N'Daños', N'Paro de emergencia', 11),
        (N'Daños', N'Ruedas', 12),
        (N'Daños', N'Sensor', 13),
        (N'Daños', N'Tapa de compartimento de batería', 14),
        (N'Daños', N'Transmisión', 15),
        (N'Daños', N'Volante', 16)
    ) AS x (Categoria, Nombre, Orden)
    WHERE t.FlujoMantenimiento = 'Electrico' AND (t.Nombre LIKE '%transpaleta%' OR t.Nombre LIKE '%traspaleta%');
    DECLARE @componentes int = (SELECT COUNT(*) FROM dbo.CatalogoFallas WHERE Lista = 'Componente');
    PRINT CONCAT('Catálogo de fallas cargado: ', @componentes, ' componentes.');
END
GO

-- ----- Checklists sin punto final (como en el Anexo) --------------------------------
UPDATE a SET Descripcion = LEFT(a.Descripcion, LEN(a.Descripcion) - 1)
FROM dbo.ChecklistPreventivoActividades a
WHERE RIGHT(a.Descripcion, 1) = '.';
GO

-- ----- Fecha del último preventivo ---------------------------------------------------
UPDATE v SET FechaUltimoPreventivo = x.Fecha
FROM dbo.Vehiculos v
JOIN (SELECT VehiculoId, MAX(FechaValidacion) AS Fecha FROM dbo.OrdenesTrabajo
      WHERE Flujo = 'Electrico' AND TipoMantenimiento = 'Preventivo' AND FechaValidacion IS NOT NULL
      GROUP BY VehiculoId) x ON x.VehiculoId = v.Id
WHERE v.FechaUltimoPreventivo IS NULL;
GO

-- ----- Entregas ya aprobadas por el Líder: el equipo queda liberado (Operativo) -------
UPDATE v SET Estado = 1
FROM dbo.Vehiculos v
JOIN dbo.OrdenesTrabajo o ON o.VehiculoId = v.Id
WHERE o.Flujo = 'Electrico' AND o.FechaAprobacionEntrega IS NOT NULL AND o.FechaDocumentoEntrega IS NULL
  AND o.Estado NOT IN (6, 7, 8);
GO
PRINT 'Script 25 (flujo eléctrico, versión final) aplicado.';
