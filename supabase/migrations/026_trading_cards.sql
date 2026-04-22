-- Migration 026: Trading cards + card sets (owner's personal collection).
--
-- Closes the D1 decision from the main-app diagnostic — the /owner/cards
-- page was 100% mocked (~1,865 lines of code with zero DB backing).
-- Bernardo decided: wire it to the DB so the morador can actually
-- persist card additions, scan updates via /api/ocr, and see values
-- fluctuate over time.
--
-- ─── Model ───────────────────────────────────────────────────────────
--
-- trading_cards — one row per physical card instance in a collection.
--   · property_id scopes via property_memberships (same RLS pattern as
--     every other owner-owned entity)
--   · Only 'owner' role can INSERT/UPDATE/DELETE; manager/staff can
--     SELECT so they can see the collection (useful for insurance,
--     housekeeping won't move the ones marked graded=true).
--
-- card_sets — reference catalog (Pokemon Scarlet & Violet Base, MTG
-- Commander Masters, etc). NOT property-scoped — same catalog for every
-- morador. Read-only for authenticated users, writes only via migrations
-- or admin SQL console.
--
-- ─── Game + rarity enums ─────────────────────────────────────────────
-- Kept as plain text (not enum types) because card games evolve
-- (new TCGs launch, new rarity tiers ship mid-set). Text + CHECK gives
-- us the safety of enumeration at a fraction of the maintenance cost
-- of an enum type.

-- ─── card_sets ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS card_sets (
  code          text PRIMARY KEY,
  name          text NOT NULL,
  game          text NOT NULL CHECK (game IN (
    'pokemon', 'magic', 'yugioh', 'one_piece', 'gundam',
    'lol_riftbound', 'star_wars', 'lorcana', 'dragon_ball', 'digimon'
  )),
  release_date  text,             -- "2023-08" format kept from mock; loose on purpose
  total_cards   integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_card_sets_game ON card_sets(game);

ALTER TABLE card_sets ENABLE ROW LEVEL SECURITY;

-- Reference data: any authenticated user can read. Writes only via
-- service role (seed migrations + admin SQL console).
DROP POLICY IF EXISTS card_sets_read ON card_sets;
CREATE POLICY card_sets_read ON card_sets
  FOR SELECT USING (auth.role() = 'authenticated');

-- ─── trading_cards ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS trading_cards (
  id              text PRIMARY KEY,
  property_id     text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            text NOT NULL,
  game            text NOT NULL CHECK (game IN (
    'pokemon', 'magic', 'yugioh', 'one_piece', 'gundam',
    'lol_riftbound', 'star_wars', 'lorcana', 'dragon_ball', 'digimon'
  )),
  set_name        text NOT NULL,
  set_code        text,            -- soft FK to card_sets.code; nullable because scans can precede catalog updates
  number          text,            -- "223/197" format
  rarity          text NOT NULL CHECK (rarity IN (
    'common', 'uncommon', 'rare', 'holo', 'ultra_rare',
    'secret_rare', 'illustration_rare'
  )),
  condition       text NOT NULL DEFAULT 'near_mint' CHECK (condition IN (
    'mint', 'near_mint', 'excellent', 'good', 'played'
  )),
  quantity        integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  purchase_price  numeric(10, 2) NOT NULL DEFAULT 0,
  current_value   numeric(10, 2) NOT NULL DEFAULT 0,
  image_url       text,
  type            text,
  graded          boolean NOT NULL DEFAULT false,
  grading_score   numeric(3, 1),   -- 9.5, 10.0, etc
  date_added      timestamptz NOT NULL DEFAULT now(),
  notes           text,
  cardmarket_url  text,
  edition         text,
  foil_type       text,
  source_url      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trading_cards_property ON trading_cards(property_id);
CREATE INDEX IF NOT EXISTS idx_trading_cards_game ON trading_cards(property_id, game);
CREATE INDEX IF NOT EXISTS idx_trading_cards_date ON trading_cards(property_id, date_added DESC);
CREATE INDEX IF NOT EXISTS idx_trading_cards_graded ON trading_cards(property_id)
  WHERE graded = true;

ALTER TABLE trading_cards ENABLE ROW LEVEL SECURITY;

-- Property-scoped read: any property member (owner/manager/staff).
-- Insurance + housekeeping pragmatics — staff should be able to see the
-- valuable graded collection exists before moving furniture near it.
DROP POLICY IF EXISTS trading_cards_read ON trading_cards;
CREATE POLICY trading_cards_read ON trading_cards
  FOR SELECT USING (
    property_id IN (SELECT property_id FROM user_property_ids())
  );

-- Writes: owner only. The morador owns the collection — staff shouldn't
-- edit it even if they can see it.
DROP POLICY IF EXISTS trading_cards_write_owner ON trading_cards;
CREATE POLICY trading_cards_write_owner ON trading_cards
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = trading_cards.property_id
        AND pm.role = 'owner'
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM property_memberships pm
      WHERE pm.auth_user_id = auth.uid()
        AND pm.property_id = trading_cards.property_id
        AND pm.role = 'owner'
    )
  );

-- Touch updated_at on every UPDATE.
CREATE OR REPLACE FUNCTION trading_cards_touch_updated()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trading_cards_updated_at ON trading_cards;
CREATE TRIGGER trading_cards_updated_at
  BEFORE UPDATE ON trading_cards
  FOR EACH ROW EXECUTE FUNCTION trading_cards_touch_updated();

-- ─── Seed card_sets from the curated list in src/lib/card-data.ts ────
-- These are the 10 sets the mock collection referenced. Adding more is
-- a one-liner in the SQL console or another migration.

INSERT INTO card_sets (code, name, game, release_date, total_cards) VALUES
  ('sv3',       'Obsidian Flames',         'pokemon', '2023-08', 230),
  ('sv3pt5',    'Pokemon 151',             'pokemon', '2023-09', 207),
  ('sv1',       'Scarlet & Violet Base',   'pokemon', '2023-03', 252),
  ('swsh12pt5', 'Crown Zenith',            'pokemon', '2023-01', 159),
  ('swsh11',    'Lost Origin',             'pokemon', '2022-09', 217),
  ('swsh7',     'Evolving Skies',          'pokemon', '2021-08', 237),
  ('swsh4',     'Vivid Voltage',           'pokemon', '2020-11', 203),
  ('xy12',      'Evolutions',              'pokemon', '2016-11', 108),
  ('base1',     'Base Set',                'pokemon', '1999-01', 102),
  ('sv10',      'Supercharged Spark',      'pokemon', '2025-10', 250)
ON CONFLICT (code) DO NOTHING;
