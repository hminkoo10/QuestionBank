-- A class's subject (its icon) and color, as its teacher chose them; NULL means the app picks
-- them from the class's name (lib/class-themes.js).
ALTER TABLE classes ADD COLUMN subject text;
ALTER TABLE classes ADD COLUMN color text;
