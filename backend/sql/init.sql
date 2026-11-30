-- =========================================================
-- Killa Moda - Esquema inicial + datos de ejemplo
-- Es idempotente: se puede ejecutar muchas veces sin duplicar.
-- El backend lo ejecuta automáticamente al arrancar.
-- =========================================================

CREATE TABLE IF NOT EXISTS productos (
  id          SERIAL PRIMARY KEY,
  sku         VARCHAR(40)  NOT NULL UNIQUE,
  nombre      VARCHAR(120) NOT NULL,
  descripcion TEXT,
  categoria   VARCHAR(40)  NOT NULL,
  talla       VARCHAR(5)   NOT NULL,
  color       VARCHAR(30)  NOT NULL,
  color_hex   CHAR(7)      NOT NULL DEFAULT '#888888' CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  precio      NUMERIC(10,2) NOT NULL CHECK (precio > 0),
  stock       INTEGER      NOT NULL CHECK (stock >= 0),
  creado_en   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pedidos (
  id             SERIAL PRIMARY KEY,
  cliente_nombre VARCHAR(100) NOT NULL,
  cliente_email  VARCHAR(150) NOT NULL,
  total          NUMERIC(10,2) NOT NULL CHECK (total >= 0),
  estado         VARCHAR(20)  NOT NULL DEFAULT 'PENDIENTE',
  creado_en      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS detalle_pedido (
  id              SERIAL PRIMARY KEY,
  pedido_id       INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  producto_id     INTEGER NOT NULL REFERENCES productos(id),
  cantidad        INTEGER NOT NULL CHECK (cantidad > 0),
  precio_unitario NUMERIC(10,2) NOT NULL,
  subtotal        NUMERIC(10,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_detalle_pedido_pedido ON detalle_pedido(pedido_id);
CREATE INDEX IF NOT EXISTS idx_productos_categoria  ON productos(categoria);

-- ---------- Catálogo de ejemplo (cada fila = una variante talla/color) ----------
INSERT INTO productos (sku, nombre, descripcion, categoria, talla, color, color_hex, precio, stock) VALUES
  ('POL-PIMA-BLA-S',  'Polo básico algodón pima', 'Polo de algodón pima peruano, suave y fresco.', 'Polos', 'S',  'Blanco', '#F5F5F0', 49.90, 25),
  ('POL-PIMA-BLA-M',  'Polo básico algodón pima', 'Polo de algodón pima peruano, suave y fresco.', 'Polos', 'M',  'Blanco', '#F5F5F0', 49.90, 30),
  ('POL-PIMA-BLA-L',  'Polo básico algodón pima', 'Polo de algodón pima peruano, suave y fresco.', 'Polos', 'L',  'Blanco', '#F5F5F0', 49.90, 20),
  ('POL-PIMA-NEG-S',  'Polo básico algodón pima', 'Polo de algodón pima peruano, suave y fresco.', 'Polos', 'S',  'Negro',  '#1F1F1F', 49.90, 15),
  ('POL-PIMA-NEG-M',  'Polo básico algodón pima', 'Polo de algodón pima peruano, suave y fresco.', 'Polos', 'M',  'Negro',  '#1F1F1F', 49.90, 0),
  ('POL-PIMA-NEG-L',  'Polo básico algodón pima', 'Polo de algodón pima peruano, suave y fresco.', 'Polos', 'L',  'Negro',  '#1F1F1F', 49.90, 12),
  ('CHO-ALP-BEI-S',   'Chompa de alpaca',         'Chompa tejida con fibra de alpaca, abrigadora y ligera.', 'Chompas', 'S', 'Beige', '#D8C3A5', 189.00, 8),
  ('CHO-ALP-BEI-M',   'Chompa de alpaca',         'Chompa tejida con fibra de alpaca, abrigadora y ligera.', 'Chompas', 'M', 'Beige', '#D8C3A5', 189.00, 10),
  ('CHO-ALP-GRI-M',   'Chompa de alpaca',         'Chompa tejida con fibra de alpaca, abrigadora y ligera.', 'Chompas', 'M', 'Gris',  '#8E8D8A', 189.00, 6),
  ('CHO-ALP-GRI-L',   'Chompa de alpaca',         'Chompa tejida con fibra de alpaca, abrigadora y ligera.', 'Chompas', 'L', 'Gris',  '#8E8D8A', 189.00, 4),
  ('CAS-DEN-AZU-M',   'Casaca denim clásica',     'Casaca de jean con botones metálicos.', 'Casacas', 'M',  'Azul',   '#3B5B92', 159.90, 9),
  ('CAS-DEN-AZU-L',   'Casaca denim clásica',     'Casaca de jean con botones metálicos.', 'Casacas', 'L',  'Azul',   '#3B5B92', 159.90, 7),
  ('CAS-DEN-AZU-XL',  'Casaca denim clásica',     'Casaca de jean con botones metálicos.', 'Casacas', 'XL', 'Azul',   '#3B5B92', 159.90, 3),
  ('VES-LIN-TER-S',   'Vestido de lino',          'Vestido midi de lino, ideal para verano.', 'Vestidos', 'S', 'Terracota', '#C0643F', 139.00, 11),
  ('VES-LIN-TER-M',   'Vestido de lino',          'Vestido midi de lino, ideal para verano.', 'Vestidos', 'M', 'Terracota', '#C0643F', 139.00, 9),
  ('VES-LIN-ARE-M',   'Vestido de lino',          'Vestido midi de lino, ideal para verano.', 'Vestidos', 'M', 'Arena',     '#E3D5B8', 139.00, 5),
  ('POL-CAP-OLI-M',   'Polera con capucha',       'Polera de franela con capucha y bolsillo canguro.', 'Poleras', 'M',  'Verde olivo', '#6B7B3A', 99.90, 14),
  ('POL-CAP-OLI-L',   'Polera con capucha',       'Polera de franela con capucha y bolsillo canguro.', 'Poleras', 'L',  'Verde olivo', '#6B7B3A', 99.90, 10),
  ('POL-CAP-OLI-XL',  'Polera con capucha',       'Polera de franela con capucha y bolsillo canguro.', 'Poleras', 'XL', 'Verde olivo', '#6B7B3A', 99.90, 6),
  ('POL-CAP-VIN-L',   'Polera con capucha',       'Polera de franela con capucha y bolsillo canguro.', 'Poleras', 'L',  'Vino',        '#6D1A36', 99.90, 8)
ON CONFLICT (sku) DO NOTHING;

-- =========================================================
-- Versión 2: pagos, seguimiento de pedidos y administración
-- (ALTER ... IF NOT EXISTS: se puede ejecutar muchas veces)
-- =========================================================
ALTER TABLE productos ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS codigo         VARCHAR(12);
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS token_cliente  VARCHAR(64);
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS telefono       VARCHAR(20);
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS direccion      VARCHAR(200);
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS metodo_pago    VARCHAR(20) NOT NULL DEFAULT 'CONTRA_ENTREGA';
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now();

-- Pedidos antiguos (antes de la v2): se les asigna código y token
UPDATE pedidos SET codigo = 'KM-' || lpad(id::text, 6, '0') WHERE codigo IS NULL;
UPDATE pedidos SET token_cliente = md5(random()::text || clock_timestamp()::text || id::text) WHERE token_cliente IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_codigo ON pedidos(codigo);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_token  ON pedidos(token_cliente);
CREATE INDEX IF NOT EXISTS idx_pedidos_estado ON pedidos(estado);

-- Historial de estados (línea de tiempo del pedido)
CREATE TABLE IF NOT EXISTS pedido_historial (
  id        SERIAL PRIMARY KEY,
  pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  estado    VARCHAR(20) NOT NULL,
  nota      VARCHAR(200),
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_historial_pedido ON pedido_historial(pedido_id);

INSERT INTO pedido_historial (pedido_id, estado, nota, creado_en)
SELECT p.id, p.estado, 'Pedido registrado', p.creado_en
  FROM pedidos p
 WHERE NOT EXISTS (SELECT 1 FROM pedido_historial h WHERE h.pedido_id = p.id);

-- =========================================================
-- Versión 4: cuentas de usuario con roles (CLIENTE / ADMIN) y pagos reales
-- =========================================================
CREATE TABLE IF NOT EXISTS usuarios (
  id            SERIAL PRIMARY KEY,
  nombre        VARCHAR(100) NOT NULL,
  email         VARCHAR(150) NOT NULL UNIQUE,
  telefono      VARCHAR(20),
  direccion     VARCHAR(200),
  password_hash VARCHAR(255) NOT NULL,            -- nunca la contraseña: solo su hash (scrypt + sal)
  rol           VARCHAR(10)  NOT NULL DEFAULT 'CLIENTE' CHECK (rol IN ('CLIENTE', 'ADMIN')),
  activo        BOOLEAN      NOT NULL DEFAULT true,
  creado_en     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  ultimo_acceso TIMESTAMPTZ
);

ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS usuario_id        INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS referencia_pago   VARCHAR(100);  -- N° de operación Yape / transferencia / Mercado Pago
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mp_preferencia_id VARCHAR(100);
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mp_pago_id        VARCHAR(50);
CREATE INDEX IF NOT EXISTS idx_pedidos_usuario ON pedidos(usuario_id);
CREATE INDEX IF NOT EXISTS idx_pedidos_creado  ON pedidos(creado_en);
