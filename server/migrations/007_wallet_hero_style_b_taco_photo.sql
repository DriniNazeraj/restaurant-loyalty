-- B-taco-photo uses the same strip rule as B-taco: /wallet/<style>/stamps-5-{n}.png when N=5.
ALTER TABLE restaurants DROP CONSTRAINT IF EXISTS restaurants_wallet_hero_style_known;
ALTER TABLE restaurants
  ADD CONSTRAINT restaurants_wallet_hero_style_known
  CHECK (wallet_hero_style IS NULL OR wallet_hero_style IN ('B-taco', 'B-taco-photo'));
