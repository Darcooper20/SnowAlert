// Hotel programs, transfer partners and card benefits. Checked 2026-12-27.
export const PROGRAMS: Record<string, { name: string; kind: "hotel" | "bank"; search?: string; baseTiers?: string[]; brands?: string[] }> = {
  hyatt: {
    name: "World of Hyatt", kind: "hotel", search: "https://www.hyatt.com/", baseTiers: ["member"],
    brands: ["Hyatt", "Andaz", "Thompson Hotels", "Alila", "Miraval", "Dream Hotels", "Caption by Hyatt", "The Standard"],
  },
  hilton: {
    name: "Hilton Honors", kind: "hotel", search: "https://www.hilton.com/en/locations/", baseTiers: ["member"],
    brands: ["Hilton", "Hampton", "DoubleTree", "Embassy Suites", "Homewood Suites", "Home2 Suites", "Tru by Hilton", "Conrad", "Waldorf Astoria", "Curio Collection", "Canopy", "Tapestry Collection", "Motto", "Spark by Hilton", "Signia"],
  },
  ihg: {
    name: "IHG One Rewards", kind: "hotel", search: "https://www.ihg.com/", baseTiers: ["club"],
    brands: ["Holiday Inn", "InterContinental", "Crowne Plaza", "Staybridge Suites", "Candlewood Suites", "Kimpton", "Hotel Indigo", "Even Hotels", "avid", "Atwell Suites", "Garner", "voco", "Regent"],
  },
  marriott: {
    name: "Marriott Bonvoy", kind: "hotel", search: "https://www.marriott.com/", baseTiers: ["member"],
    brands: ["Marriott", "Courtyard", "Fairfield Inn", "Residence Inn", "SpringHill Suites", "TownePlace Suites", "Sheraton", "Westin", "Ritz-Carlton", "Aloft", "Element", "Four Points", "Delta Hotels", "Renaissance", "Autograph Collection", "W Hotels", "St. Regis", "Le Méridien", "Moxy", "Tribute Portfolio", "AC Hotels", "Gaylord", "JW Marriott"],
  },
  wyndham: {
    name: "Wyndham Rewards", kind: "hotel", search: "https://www.wyndhamhotels.com/", baseTiers: ["blue"],
    brands: ["Wyndham", "Days Inn", "Super 8", "Ramada", "La Quinta", "Baymont", "Microtel", "Howard Johnson", "Travelodge", "Hawthorn Suites", "Wingate", "AmericInn", "Trademark Collection", "Dolce"],
  },
  choice: {
    name: "Choice Privileges", kind: "hotel", search: "https://www.choicehotels.com/", baseTiers: ["member"],
    brands: ["Comfort Inn", "Comfort Suites", "Quality Inn", "Sleep Inn", "Econo Lodge", "Rodeway Inn", "Cambria", "Clarion", "MainStay Suites", "Ascend", "Country Inn & Suites", "Radisson", "Park Inn", "WoodSpring Suites", "Suburban Studios", "Everhome Suites"],
  },
  amex: { name: "Amex Membership Rewards", kind: "bank" },
  bilt: { name: "Bilt Rewards", kind: "bank" },
  chase: { name: "Chase Ultimate Rewards", kind: "bank" },
  citi: { name: "Citi ThankYou", kind: "bank" },
  capitalone: { name: "Capital One", kind: "bank" },
  united: { name: "United MileagePlus", kind: "bank" },
  atmos: { name: "Atmos Rewards", kind: "bank" },
};

/** `ratio` reads "bank points : hotel points". Only pairs with a checked source are listed. */
export const TRANSFERS: { from: string; to: string; ratio: string; since?: string; until?: string; source: string }[] = [
  ...["hilton", "marriott", "ihg", "wyndham"].map((to) => ({
    from: "bilt", to, ratio: "1:1", source: "https://support.biltrewards.com/hc/en-us/articles/19086448638989-Bilt-s-Transfer-Partners",
  })),
  { from: "bilt", to: "hyatt", ratio: "1:1", until: "2026-12-31", source: "https://www.bilt.com/learn/cards-that-transfer-to-united" },
  { from: "bilt", to: "hyatt", ratio: "4:3", since: "2027-01-01", source: "https://www.bilt.com/learn/cards-that-transfer-to-united" },
  ...[["hilton", "1:2"], ["marriott", "1:1"], ["choice", "1:1"]].map(([to, ratio]) => ({
    from: "amex", to: to!, ratio: ratio!, source: "https://www.bilt.com/learn/cards-that-transfer-to-united",
  })),
  { from: "citi", to: "wyndham", ratio: "1:1, or 1:0.7 on no-fee cards", source: "https://thepointsguy.com/loyalty-programs/citi-transfer-partners" },
  { from: "citi", to: "choice", ratio: "up to 1:1.5, less on no-fee cards", source: "https://www.nerdwallet.com/travel/learn/citi-transfer-partners-guide" },
];

export interface CardBenefit {
  program?: string; // set when the benefit applies to that program's hotels
  text: string;
  portal?: { name: string; url: string };
  source: string;
}

const AMEX = "https://www.americanexpress.com/us/credit-cards/card/platinum/";
const none: CardBenefit[] = [];

/** An empty list means "not verified yet", and the app says so. */
export const CARDS: { id: string; name: string; benefits: CardBenefit[] }[] = [
  {
    id: "amex-platinum", name: "Amex Platinum",
    benefits: [
      { program: "hilton", text: "Hilton Gold status, if enrolled", source: AMEX },
      { program: "marriott", text: "Marriott Gold Elite status, if enrolled", source: AMEX },
      {
        text: "Up to $300 back twice a year on prepaid Fine Hotels + Resorts and The Hotel Collection stays. Check the minimum stay before booking.",
        portal: { name: "Amex Travel", url: "https://www.americanexpress.com/en-us/travel/platinum-card-hotel-programs/" },
        source: "https://www.americanexpress.com/en-us/travel/benefits/lodging-credit/",
      },
    ],
  },
  { id: "amex-gold", name: "Amex Gold", benefits: none },
  { id: "amex-blue-business-cash", name: "Amex Blue Business Cash", benefits: none },
  { id: "hilton-honors-amex", name: "Hilton Honors Amex", benefits: none },
  { id: "hilton-surpass-amex", name: "Hilton Honors Surpass Amex", benefits: none },
  { id: "hilton-aspire-amex", name: "Hilton Honors Aspire Amex", benefits: none },
  { id: "marriott-brilliant-amex", name: "Marriott Bonvoy Brilliant Amex", benefits: none },
  { id: "marriott-boundless", name: "Marriott Bonvoy Boundless", benefits: none },
  {
    id: "world-of-hyatt", name: "World of Hyatt Card",
    benefits: [{
      program: "hyatt", text: "One free night a year, category 1-4 hotels only",
      source: "https://world.hyatt.com/content/gp/en/rewards/hyatt-credit-card.html",
    }],
  },
  { id: "ihg-premier", name: "IHG One Rewards Premier", benefits: none },
  { id: "sapphire-preferred", name: "Chase Sapphire Preferred", benefits: none },
  { id: "sapphire-reserve", name: "Chase Sapphire Reserve", benefits: none },
  ...[["united-quest", "United Quest"], ["united-club", "United Club"], ["united-club-business", "United Club Business"]].map(([id, name]) => ({
    id: id!, name: name!,
    benefits: [{
      text: "Breakfast for two, $100 property credit and possible upgrade at Renowned Hotels",
      portal: { name: "Renowned Hotels", url: "https://www.chase.com/travel/renowned-hotels" },
      source: "https://www.chase.com/travel/renowned-hotels",
    }],
  })),
  {
    id: "bilt-palladium", name: "Bilt Palladium",
    benefits: [{
      text: "$200 back twice a year on Bilt Travel stays of 2 or more nights",
      portal: { name: "Bilt Travel", url: "https://www.bilt.com/travel" },
      source: "https://www.bilt.com/card/palladium",
    }],
  },
  { id: "bilt-obsidian", name: "Bilt Obsidian", benefits: none },
  { id: "capital-one-venture-x", name: "Capital One Venture X", benefits: none },
  { id: "capital-one-venture", name: "Capital One Venture", benefits: none },
  { id: "capital-one-savor", name: "Capital One Savor", benefits: none },
  { id: "citi-strata", name: "Citi Strata", benefits: none },
  { id: "citi-strata-premier", name: "Citi Strata Premier", benefits: none },
  { id: "atmos-ascent", name: "Atmos Rewards Ascent", benefits: none },
  { id: "atmos-summit", name: "Atmos Rewards Summit", benefits: none },
  { id: "discover-it", name: "Discover it", benefits: none },
];
