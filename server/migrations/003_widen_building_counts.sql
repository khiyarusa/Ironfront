-- Some v1 worlds contain province building counts above 127 (factory/farm up to 255,
-- recruitment up to 147). Widen these columns losslessly for migrated and fresh worlds.
-- Standard MySQL/MariaDB compatible DDL.
ALTER TABLE provinces MODIFY fort SMALLINT UNSIGNED NOT NULL DEFAULT 0;
ALTER TABLE provinces MODIFY factory SMALLINT UNSIGNED NOT NULL DEFAULT 0;
ALTER TABLE provinces MODIFY farm SMALLINT UNSIGNED NOT NULL DEFAULT 0;
ALTER TABLE provinces MODIFY refinery SMALLINT UNSIGNED NOT NULL DEFAULT 0;
ALTER TABLE provinces MODIFY recruitment SMALLINT UNSIGNED NOT NULL DEFAULT 0;
