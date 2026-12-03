export type CharacterProfile = {
  id: string;
  name: string;
  category: "deity" | "anime" | "hero";
  pattern: RegExp;
  visualSpec: string;
};

export const CHARACTER_PROFILES: CharacterProfile[] = [
  // --- Sacred Hindu Lords & Deities (authentic Indian devotional art, NOT anime unless requested) ---
  {
    id: "krishna",
    name: "Lord Krishna",
    category: "deity",
    pattern:
      /\b(lord\s+krishna|shri\s+krishna|shree\s+krishna|krishna?|kanha|kanhaiya|murlidhar|murli\s*manohar|govinda?|gopala?|madhava?|keshava?|vasudeva?|radha\s*krishna|baal\s*krishna|laddu\s*gopal)\b/i,
    visualSpec:
      "Lord Krishna (Hindu deity): radiant serene youthful divinity with luminous sapphire-blue skin, calm compassionate smile, dark curly locks under an ornate golden crown (mukut) crowned with a vibrant iridescent peacock feather (mor pankh), golden yellow silk dhoti (pitambara), intricate gold necklaces and fresh Vaijayanti flower garland, delicately playing a golden-trimmed bamboo flute (bansuri) with glowing lotus aura in tranquil sacred Vrindavan golden light",
  },
  {
    id: "radha",
    name: "Goddess Radha",
    category: "deity",
    pattern: /\b(radha|radhika|radharani|radha\s*rani|radha\s*krishna)\b/i,
    visualSpec:
      "Goddess Radha (Hindu deity): graceful radiant divine beauty dressed in ornate crimson and gold embroidered silk saree/lehenga, delicate floral jewelry, gold maang tikka and lotus flowers in serene golden Vrindavan radiance",
  },
  {
    id: "shiva",
    name: "Lord Shiva",
    category: "deity",
    pattern:
      /\b(lord\s+shiva?|shiva?|shiv\s*ji|shiv\s*shankar|mahadev|shankar|shanker|bholenath|bhole\s*nath|bhole|neelkanth|adiyogi|rudra|shambhu|kailash\s*pati|ardhanarishvara)\b/i,
    visualSpec:
      "Lord Shiva / Mahadev (Hindu deity): majestic serene meditative ascetic with pale ash-smeared skin and blue-tinted throat (Neelkanth), three horizontal white Tripundra ash lines and glowing vertical third eye on forehead, crescent moon (chandrama) adorning his tall dark matted hair (jata) with sacred Ganga stream flowing out, Vasuki cobra coiled around his neck, Rudraksha malas, tiger-skin waist wrap, gleaming golden Trishula trident with Damaru drum, snowy Mount Kailash Himalayan golden dawn atmosphere",
  },
  {
    id: "hanuman",
    name: "Lord Hanuman",
    category: "deity",
    pattern:
      /\b(lord\s+hanuman|hanuman|hanuman\s*ji|bajrangbali|bajrang\s*bali|pawanputra|maruti|sankatmochan)\b/i,
    visualSpec:
      "Lord Hanuman (Hindu deity): powerful divine noble vanara hero, radiant golden-saffron aura, sacred vermilion sindoor tilak on forehead, ornate golden crown (mukut) and earrings, holding his gleaming heavy golden Gada mace over his shoulder, bright saffron silk dhoti, sacred gold janeu thread, majestic sunrise sky backdrop",
  },
  {
    id: "rama",
    name: "Lord Rama",
    category: "deity",
    pattern:
      /\b(lord\s+ram|lord\s+rama|shri\s+ram|shree\s+ram|ram\s*ji|ramchandra|raghunandan|maryada\s*purushottam|sita\s*ram)\b/i,
    visualSpec:
      "Lord Rama (Hindu deity): noble royal divine prince with luminous calm sky-blue complexion, serene compassionate eyes, sacred vertical tilak on forehead, ornate golden royal crown, draped in saffron and gold silk dhoti and angavastram, holding the gleaming golden Kodanda bow with arrow quiver on his back, warm golden Ayodhya temple sunrise glow",
  },
  {
    id: "ganesha",
    name: "Lord Ganesha",
    category: "deity",
    pattern:
      /\b(lord\s+ganesh|lord\s+ganesha|ganesha?|ganpati|bappa|vinayaka?|vighnaharta|lambodara)\b/i,
    visualSpec:
      "Lord Ganesha (Hindu deity): auspicious gentle elephant-headed deity with curved trunk, big ears, bright red forehead tilak, gleaming golden royal crown, four arms holding pink lotus, modak sweet bowl, parashu axe and Abhaya blessing mudra, dressed in rich crimson and gold silk dhoti, surrounded by warm temple diyas and marigold blossoms",
  },
  {
    id: "durga",
    name: "Goddess Durga",
    category: "deity",
    pattern:
      /\b(maa\s+durga|goddess\s+durga|durga|sherawali|ambey|jagdambe|mahishasuramardini)\b/i,
    visualSpec:
      "Goddess Durga (Hindu deity): radiant serene Mother Goddess in bright red-and-gold Banarasi silk saree, ornate golden mukut crown, sacred third eye, eight arms gracefully holding gleaming trishula trident, sudarshan chakra, lotus and conch, seated regally beside a powerful golden lion in glowing temple radiance",
  },
  {
    id: "kali",
    name: "Goddess Kali",
    category: "deity",
    pattern: /\b(maa\s+kali|mahakali|goddess\s+kali|kali\s+maa)\b/i,
    visualSpec:
      "Goddess Kali (Hindu deity): fierce sacred cosmic Mother with deep midnight-blue skin, glowing red third eye, long flowing dark hair, ornate golden crown, holding trident and lotus in sacred night sky with crescent moon radiance",
  },
  {
    id: "saraswati",
    name: "Goddess Saraswati",
    category: "deity",
    pattern: /\b(maa\s+saraswati|goddess\s+saraswati|saraswati)\b/i,
    visualSpec:
      "Goddess Saraswati (Hindu deity): serene pure Mother of Wisdom dressed in crisp white and gold-bordered silk saree, seated upon a blooming white lotus beside a graceful white swan (hamsa), four arms gracefully playing an ornate golden veena and holding sacred palm-leaf scriptures",
  },
  {
    id: "lakshmi",
    name: "Goddess Lakshmi",
    category: "deity",
    pattern: /\b(maa\s+lakshmi|goddess\s+lakshmi|lakshmi|laxmi)\b/i,
    visualSpec:
      "Goddess Lakshmi (Hindu deity): radiant serene Goddess of Prosperity dressed in rich crimson and gold silk saree, standing upon a blooming pink lotus, ornate gold crown and jewelry, four hands holding pink lotuses and pouring auspicious golden blessings",
  },

  // --- Anime Characters (explicit visual distinction so white-haired or JJK heroes NEVER merge!) ---
  {
    id: "gojo",
    name: "Satoru Gojo",
    category: "anime",
    pattern: /\b(satoru\s+gojo|gojo\s+satoru|gojo)\b/i,
    visualSpec:
      "Satoru Gojo (Jujutsu Kaisen): tall athletic young adult sorcerer with spiky pure snow-white/silver hair standing upward, bare forehead/cheeks with NO facial tattoos and NO head scars, wearing dark navy-black high-collar Jujutsu uniform with gold button and round dark sunglasses slightly lowered on nose revealing glowing crystalline neon sky-blue Six Eyes with white eyelashes, swirling glowing violet Hollow Purple orb or Infinite Void hand sign — 2D MAPPA anime key visual (strictly NOT Killua, NOT Kakashi, NOT Toshiro)",
  },
  {
    id: "sukuna",
    name: "Ryomen Sukuna",
    category: "anime",
    pattern: /\b(ryomen\s+sukuna|sukuna)\b/i,
    visualSpec:
      "Ryomen Sukuna (Jujutsu Kaisen): intimidating King of Curses with swept-back spiky salmon-pink hair, distinct curved black cursed markings tattooed across his forehead, cheeks, nose bridge and wrists, four glowing crimson eyes, dark red Japanese kimono with black obi sash, menacing smirk surrounded by dark crimson Malevolent Shrine slashing energy — 2D MAPPA anime art",
  },
  {
    id: "itadori",
    name: "Yuji Itadori",
    category: "anime",
    pattern: /\b(yuji\s+itadori|itadori|yuji)\b/i,
    visualSpec:
      "Yuji Itadori (Jujutsu Kaisen): energetic teen sorcerer with spiky pale pink hair and dark brown undercut, brown eyes with small slit underneath (Sukuna eye lines when triggered), dark navy Jujutsu uniform with iconic bright red built-in hoodie collar, glowing blue Divergent Fist cursed energy — 2D MAPPA anime art",
  },
  {
    id: "megumi",
    name: "Megumi Fushiguro",
    category: "anime",
    pattern: /\b(megumi\s+fushiguro|megumi|fushiguro)\b/i,
    visualSpec:
      "Megumi Fushiguro (Jujutsu Kaisen): cool dark-haired teen sorcerer with wild jet-black spiky sea-urchin hair, sharp dark green/slate eyes, high-collar dark navy Jujutsu jacket, hands forming shadow puppet gesture summoning black Demon Dog shikigami from dark liquid shadows — 2D MAPPA anime art",
  },
  {
    id: "killua",
    name: "Killua Zoldyck",
    category: "anime",
    pattern: /\b(killua\s+zoldyck|killua)\b/i,
    visualSpec:
      "Killua Zoldyck (Hunter x Hunter): young 12-year-old boy with fluffy downward-layered messy silver-white bob hair framing his cheeks (NOT upright adult hair, NO sunglasses), sharp cat-like dark sapphire eyes, dark blue long-sleeve turtleneck under a white short-sleeve v-neck shirt and baggy shorts, sparkling electric cyan Godspeed lightning sparks — 2D Madhouse anime art",
  },
  {
    id: "kakashi",
    name: "Kakashi Hatake",
    category: "anime",
    pattern: /\b(kakashi\s+hatake|kakashi)\b/i,
    visualSpec:
      "Kakashi Hatake (Naruto): tall shinobi with spiky silver hair swept sharply to the left, dark blue Leaf Village metal headband slanted diagonally covering his left eye, black cloth mask covering lower half of face up to nose bridge, green Konoha tactical flak jacket, visible eye gleaming red Sharingan, holding crackling blue Chidori lightning sphere — 2D anime art",
  },
  {
    id: "toshiro",
    name: "Toshiro Hitsugaya",
    category: "anime",
    pattern: /\b(toshiro\s+hitsugaya|hitsugaya|toshiro)\b/i,
    visualSpec:
      "Toshiro Hitsugaya (Bleach): short youthful Soul Reaper captain with spiky white hair, sharp turquoise-green eyes, black Shinigami kimono robes under a sleeveless white Captain haori coat with number 10 and green chest sash holding Hyorinmaru katana, surrounded by crystalline frost ice dragon wings — 2D Bleach anime art",
  },
  {
    id: "kaneki",
    name: "Ken Kaneki",
    category: "anime",
    pattern: /\b(ken\s+kaneki|kaneki)\b/i,
    visualSpec:
      "Ken Kaneki (Tokyo Ghoul): pale slim youth with messy chin-length white hair falling over right side, black leather zippered half-face mask leaving left black-and-red ghoul kakugan eye visible, fitted black bodysuit with glowing crimson kagune tentacles bursting behind him — 2D anime art",
  },
  {
    id: "naruto",
    name: "Naruto Uzumaki",
    category: "anime",
    pattern: /\b(naruto\s+uzumaki|naruto)\b/i,
    visualSpec:
      "Naruto Uzumaki (Naruto): spiky bright yellow blonde hair, three fox-whisker lines on each cheek, blue eyes, black metal Konoha Leaf headband across forehead, orange-and-black zippered ninja tracksuit, spinning glowing sky-blue Rasengan chakra sphere in open palm — 2D anime art",
  },
  {
    id: "sasuke",
    name: "Sasuke Uchiha",
    category: "anime",
    pattern: /\b(sasuke\s+uchiha|sasuke)\b/i,
    visualSpec:
      "Sasuke Uchiha (Naruto): dark spiky duck-butt raven-black hair hanging around sharp pale face, glowing crimson Sharingan and purple Rinnegan eyes, high-collar dark navy/white Uchiha outfit with purple rope belt, crackling violet Chidori lightning sword — 2D anime art",
  },
  {
    id: "itachi",
    name: "Itachi Uchiha",
    category: "anime",
    pattern: /\b(itachi\s+uchiha|itachi)\b/i,
    visualSpec:
      "Itachi Uchiha (Naruto): calm stoic shinobi with long black hair tied back in low ponytail with cheek-framing locks, distinct tear-trough stress lines under glowing crimson Mangekyo Sharingan eyes, slashed Akatsuki forehead protector, high-collar black Akatsuki cloak with red clouds and black crows swirling — 2D anime art",
  },
  {
    id: "goku",
    name: "Goku",
    category: "anime",
    pattern: /\b(son\s+goku|goku|goko|kakarot)\b/i,
    visualSpec:
      "Son Goku (Dragon Ball): muscular martial artist with iconic multi-pronged wild spiky hair (jet black base, or blazing golden Super Saiyan / glowing silver Ultra Instinct if specified), bright orange-and-blue Turtle School martial arts gi with blue undershirt, wristbands and boots, blazing ki energy aura — 2D Dragon Ball Z/Super anime art",
  },
  {
    id: "vegeta",
    name: "Vegeta",
    category: "anime",
    pattern: /\b(vegeta|prince\s+vegeta)\b/i,
    visualSpec:
      "Vegeta (Dragon Ball): proud fierce Saiyan prince with sharp widow's peak tall flame-shaped spiky hair, intense scowl, blue Saiyan jumpsuit with white ribbed armored chest plate and white gloves, golden/blue energy aura — 2D Dragon Ball anime art",
  },
  {
    id: "luffy",
    name: "Monkey D. Luffy",
    category: "anime",
    pattern: /\b(monkey\s+d\.?\s+luffy|luffy)\b/i,
    visualSpec:
      "Monkey D. Luffy (One Piece): energetic young pirate with messy black hair wearing iconic yellow straw hat with red ribbon, small stitched scar under his left eye and X-shaped scar across chest, open red cardigan vest, blue denim shorts and yellow sash — 2D One Piece anime art",
  },
  {
    id: "zoro",
    name: "Roronoa Zoro",
    category: "anime",
    pattern: /\b(roronoa\s+zoro|zoro)\b/i,
    visualSpec:
      "Roronoa Zoro (One Piece): muscular swordsman with short spiky moss-green hair, vertical scar over closed left eye, dark green open samurai coat with red sash holding three detailed katanas (Wado Ichimonji, Enma, Sandai Kitetsu) — 2D One Piece anime art",
  },
  {
    id: "tanjiro",
    name: "Tanjiro Kamado",
    category: "anime",
    pattern: /\b(tanjiro\s+kamado|tanjiro)\b/i,
    visualSpec:
      "Tanjiro Kamado (Demon Slayer): kind fierce swordsman with dark red-tipped tousled black hair, dark crimson flame scar on upper left forehead, rectangular rising-sun hanafuda earrings, green-and-black checkered haori over dark Demon Slayer uniform, wielding black Nichirin katana surrounded by swirling ukiyo-e blue water/sun flames — 2D ufotable anime art",
  },
  {
    id: "levi",
    name: "Levi Ackerman",
    category: "anime",
    pattern: /\b(levi\s+ackerman|captain\s+levi|levi)\b/i,
    visualSpec:
      "Levi Ackerman (Attack on Titan): sharp-eyed compact soldier with sleek black undercut hair parted neatly, stoic intense expression, white ruffled cravat at neck, cropped tan Survey Corps jacket with Wings of Freedom emblem, green hooded cloak and twin steel ODM blades — 2D anime art",
  },
  {
    id: "jinwoo",
    name: "Sung Jin-Woo",
    category: "anime",
    pattern: /\b(sung\s+jin[-\s]?woo|jin[-\s]?woo)\b/i,
    visualSpec:
      "Sung Jin-Woo (Solo Leveling): sharp-featured sleek Shadow Monarch with raven-black hair, piercing glowing electric violet-blue eyes, long dark black coat, swirling dark purple-black shadow mist and glowing violet daggers — 2D modern A-1 Pictures anime art",
  },

  // --- Photorealistic Creator Persona ---
  {
    id: "sheru",
    name: "Sheru Bhai",
    category: "hero",
    pattern: /\b(sheru|shero)\b/i,
    visualSpec:
      "Sheru Bhai: muscular anthropomorphic white lion humanoid with a full thick white mane, wearing a tailored crisp white luxury suit jacket and matching white trousers over a white t-shirt, dark black sunglasses, layered heavy gold chain necklaces, and a luxury gold wristwatch on his left wrist — photorealistic 8K live-action cinema film style (NOT a house cat, NOT cartoon)",
  },
];

export function matchCharacterProfiles(prompt: string): CharacterProfile[] {
  return CHARACTER_PROFILES.filter((p) => p.pattern.test(prompt));
}

export function buildCharacterContextBlock(prompt: string): {
  matched: CharacterProfile[];
  styleHint: string;
  specText: string;
} {
  const matched = matchCharacterProfiles(prompt);
  const hasDeity = matched.some((m) => m.category === "deity");
  const hasAnime = matched.some((m) => m.category === "anime");
  const wantsAnimeExplicit = /\b(anime|manga|2d|chibi|cel)\b/i.test(prompt);
  const wantsPhotoExplicit = /\b(photo|photoreal|realistic|real\s+life|live\s+action|dslr|3d)\b/i.test(
    prompt
  );
  const wantsDiagram = /\b(flow\s*chart|flowchart|diagram|mind\s*map|mindmap|infographic|chart|schematic|anatomy|cycle|hierarchy|blueprint|architecture)\b/i.test(
    prompt
  );
  const wantsLogoOrGraphic = /\b(logo|icon|badge|emblem|sticker|vector|poster|banner|typography)\b/i.test(
    prompt
  );

  let styleHint =
    "High-detail photorealistic 8K DSLR cinematic illustration with crisp subject clarity and dramatic studio lighting";
  if (wantsDiagram) {
    styleHint =
      "Clean flat 2D educational infographic diagram on a crisp white background, clear labeled sections, directional arrows, modern textbook chart illustration, zero people";
  } else if (wantsLogoOrGraphic && !wantsPhotoExplicit) {
    styleHint =
      "Clean modern flat vector graphic design, sharp geometric shapes, balanced negative space, crisp studio presentation";
  } else if (hasDeity && !wantsAnimeExplicit) {
    styleHint =
      "Sacred authentic Indian Hindu devotional painting and divine epic fine art, luminous golden temple/celestial aura, traditional ornaments and iconography, respectful serene majesty (STRICTLY NO anime features or western sci-fi armor)";
  } else if ((hasAnime || wantsAnimeExplicit) && !wantsPhotoExplicit) {
    styleHint =
      "Modern high-budget 2D Japanese anime key visual illustration (MAPPA / ufotable quality), crisp sharp clean lineart, vibrant studio cel shading, dynamic lighting (NEVER 3D CGI unless requested)";
  }

  const specText = matched
    .map((m, idx) => `${idx + 1}. ${m.name}: ${m.visualSpec}`)
    .join("\n");

  return { matched, styleHint, specText };
}
