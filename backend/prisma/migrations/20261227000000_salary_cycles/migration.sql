ALTER TABLE users ADD COLUMN start_day INTEGER NOT NULL DEFAULT 1 CHECK(start_day BETWEEN 1 AND 31);
ALTER TABLE budgets ADD COLUMN start_day INTEGER NOT NULL DEFAULT 1 CHECK(start_day BETWEEN 1 AND 31);
CREATE UNIQUE INDEX budgets_user_id_category_id_month_year_start_day_key
 ON budgets(user_id, category_id, month, year, start_day);
DROP INDEX budgets_user_id_category_id_month_year_key;
