// The sister sites the hub links to. An address report's own links pass the address (and School
// Finder the ZIP too), so each can link back to the report. Never an owner or anything else
// from the page. The main nav opens them without an address.

// NOLA Atlas School Finder (school seats, chances and tuition for Jefferson and Orleans).
export const SCHOOLS_URL = "https://schools.nolaatlas.com/";
// School Finder's 3D page. The 3D Atlas bar opens this; the 2D nav still opens SCHOOLS_URL.
export const SCHOOLS_3D_URL = "https://schools.nolaatlas.com/3d";

// FloodLens (flood score plus Drainage, Levee and Surge lenses for any Louisiana address).
export const FLOODLENS_URL = "https://flood.nolaatlas.com/";
// FloodLens's own 3D page. The 3D Atlas bar opens this; a tapped tract still uses floodLens3dUrl.
export const FLOODLENS_3D_URL = "https://flood.nolaatlas.com/3d";

// NOLA Atlas People (Census population, age and sex, and household income by ZIP).
export const PEOPLE_URL = "https://people.nolaatlas.com/";

/** People opened on one ZIP. Only the ZIP: nothing else from the page. */
export function peopleLink(zip) {
  return zip ? `${PEOPLE_URL}?${new URLSearchParams({ zip })}` : PEOPLE_URL;
}

/** FloodLens opened on an address, optionally on one lens (home, drains, levees, surge). */
export function floodLensLink(address, lens) {
  const q = new URLSearchParams({ address });
  if (lens) q.set("lens", lens);
  return `${FLOODLENS_URL}?${q}`;
}
