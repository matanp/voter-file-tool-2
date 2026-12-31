-- "No legislative district" is stored only as -1 (LEG_DISTRICT_SENTINEL). A 0
-- names a second committee for the same election district. Fails if a 0 exists.
ALTER TABLE "CommitteeList"
  ADD CONSTRAINT "CommitteeList_legDistrict_check"
  CHECK ("legDistrict" = -1 OR "legDistrict" > 0);

ALTER TABLE "LtedDistrictCrosswalk"
  ADD CONSTRAINT "LtedDistrictCrosswalk_legDistrict_check"
  CHECK ("legDistrict" = -1 OR "legDistrict" > 0);
