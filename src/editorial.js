// Editorial copy for the shop, keyed by Fourthwall product slug.
// Prices, sizes and photos still come from Fourthwall; this file is the words around them.
// A product without an entry here falls back to its Fourthwall description.
//
// Fields:
//   collection  – which drop (key in COLLECTIONS); its name shows above the title
//   piece       – piece number within the collection (shown as "Piece 001")
//   tagline     – one line under the title
//   story       – paragraphs of product description
//   placard     – gallery-label rows: [label, value] (shown under "The piece")

// The full-screen opening image on shop.benbraw.com, above the featured product.
//   image  – path of a file in Code/public (or a full URL); leave "" for text only
//   kind   – "photo": fills the whole screen (best for a real campaign photo)
//            "art":   shown whole, centered on a dark background (artwork, logos)
//   focus  – for photos, which part to keep when cropping: "center", "top", "60% 40%", ...
//   eyebrow / title / link – the text; the link and the bouncing arrow scroll down to the product
// The clothing brand's name, used in the shop's titles and footer.
export const BRAND = "The 0.01% Club";

export const HERO = {
  image: "", // no image: text centered on a dark background, with a scroll-down arrow
  kind: "photo",
  focus: "center",
  eyebrow: "The Rose Dream Drop",
  title: "Piece 001 — The Rose Jacket",
  link: "Discover the piece",
};

// Collection-wide copy. `manifesto` is the big statement shown below the product.
export const COLLECTIONS = {
  rosedream: {
    name: "The Rose Dream Drop",
    manifesto: {
      line1: "99.99% will settle.",
      line2: "This was made for the rest.",
      sign: "the 0.01% club",
    },
  },
};

export const EDITORIAL = {
  "0-01-club-rose-jacket": {
    collection: "rosedream",
    piece: "001",
    tagline: "For the few who don't stop.",
    story: [
      "Everyone says they want it. Almost nobody does the work.",
      "The 0.01% Club Rose Jacket is for the ones who do: the early mornings, the late nights, the plan with no plan B. The roses are the reward. The club is what it takes to earn them.",
      "Wear it as a reminder of where you're going, or as proof you're already there.",
    ],
    placard: [
      ["Piece", "0.01% Club Rose Jacket"],
      ["Drop", "Rose Dream (Drop 001)"],
      ["Colorway", "Black / Rose"],
      ["Edition", "Made to order, one at a time"],
    ],
  },
};

export function editorialFor(product) {
  const e = EDITORIAL[product.slug];
  if (!e) return null;
  return { ...e, collectionInfo: COLLECTIONS[e.collection] || null };
}
