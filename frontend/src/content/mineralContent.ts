// Conteúdo educativo fixo ("Sobre este mineral" / "Sobre este tipo de peça")
// exibido na página pública da peça (ver lib/educationalContent.ts para a
// função que decide QUAIS entradas aparecem a partir do nome da peça).
//
// Textos PT: aprovados pelo cliente, copiados literalmente — NUNCA reescrever,
// resumir ou ampliar. Textos EN: tradução fiel feita por mim (sem acrescentar
// fatos novos) — AINDA PRECISA DE REVISÃO HUMANA antes de publicar, ver
// relatório do PR feat/conteudo-mineral-tipo-peca.
//
// `keywords`: já normalizados (minúsculas, sem acento, hífen virou espaço) —
// ver normalizeProductName em lib/educationalContent.ts, que aplica a MESMA
// normalização ao nome da peça antes de comparar.
//
// `suppressedByKeys`: evita mostrar um texto genérico quando um texto mais
// específico da MESMA família mineral já casou (ex.: "ágata dendrítica"
// contém literalmente a palavra "ágata", então o texto genérico de
// ágata/calcedônia é suprimido quando o de ágata dendrítica já casou).
export interface EducationalEntry {
  key: string;
  keywords: string[];
  pt: string;
  en: string;
  suppressedByKeys?: string[];
}

// Ordem = prioridade (mais específico primeiro) — usada por
// resolveEducationalBlocks para escolher, no máximo, 2 minerais quando mais
// de 2 keywords diferentes casam com o nome da peça.
export const minerals: EducationalEntry[] = [
  {
    key: "ametista",
    keywords: ["ametista"],
    pt: "A ametista é a variedade roxa do quartzo, um mineral formado por sílica com dureza 7 na escala de Mohs. O tom vai do lilás claro ao roxo profundo e costuma se concentrar nas pontas dos cristais. É muito comum em geodos e capelas. Como a cor pode desbotar com exposição prolongada ao sol, convém manter a peça longe de luz solar direta.",
    en: "Amethyst is the purple variety of quartz, a mineral formed from silica with a hardness of 7 on the Mohs scale. Its tone ranges from light lilac to deep purple and tends to concentrate at the tips of the crystals. It is very common in geodes and cathedral geodes. Since the color can fade with prolonged sun exposure, it's best to keep the piece away from direct sunlight.",
  },
  {
    key: "citrino",
    keywords: ["citrino"],
    pt: "O citrino é a variedade do quartzo de cor amarela a alaranjada, também com dureza 7. O citrino de ocorrência natural é pouco comum, e muitas peças vendidas com esse nome vêm de ametista aquecida, o que o mercado chama de citrino queimado. A cor aquecida costuma ser mais estável do que a da ametista, mas ainda convém evitar exposição prolongada ao sol.",
    en: "Citrine is the yellow-to-orange variety of quartz, also with a hardness of 7. Naturally occurring citrine is uncommon, and many pieces sold under this name come from heat-treated amethyst, which the market calls burnt citrine (citrino queimado). The heat-treated color tends to be more stable than amethyst's, but it's still best to avoid prolonged sun exposure.",
  },
  {
    key: "cornalina",
    keywords: ["cornalina"],
    pt: "A cornalina é uma calcedônia de cor laranja a vermelho-amarronzada, devida a óxidos de ferro. Tem dureza 6,5 a 7 e aceita bom polimento.",
    en: "Carnelian is a chalcedony with an orange to reddish-brown color, caused by iron oxides. It has a hardness of 6.5 to 7 and takes a good polish.",
  },
  {
    key: "jaspe",
    keywords: ["jaspe", "jaspagata"],
    pt: "O jaspe é uma variedade opaca de sílica microcristalina, com dureza em torno de 6,5 a 7. As cores e os desenhos vêm de impurezas minerais e variam de peça para peça: bandas, manchas e padrões policromos. Tem boa resistência e polimento.",
    en: "Jasper is an opaque variety of microcrystalline silica, with a hardness of around 6.5 to 7. Its colors and patterns come from mineral impurities and vary from piece to piece: bands, spots, and multicolored patterns. It has good durability and takes a good polish.",
  },
  {
    key: "calcita",
    keywords: ["calcita"],
    pt: "A calcita é um carbonato de cálcio de dureza 3, ou seja, bem mais macia do que o quartzo. Ocorre em tons de branco, mel e amarelo. Por ser macia, risca com facilidade e reage a ácidos, inclusive a produtos de limpeza e ao suor. Convém limpá-la a seco, com pano macio, e evitar a água.",
    en: "Calcite is a calcium carbonate with a hardness of 3, meaning it's much softer than quartz. It occurs in shades of white, honey, and yellow. Being soft, it scratches easily and reacts to acids, including cleaning products and sweat. It should be cleaned dry, with a soft cloth, avoiding water.",
  },
  {
    key: "cianita",
    keywords: ["cianita"],
    pt: "A cianita forma lâminas e cristais alongados, em geral em tons de azul. Tem uma característica pouco comum: sua dureza varia conforme a direção, de cerca de 4 a 7. Por isso as peças em matriz pedem manuseio cuidadoso.",
    en: "Kyanite forms blades and elongated crystals, generally in shades of blue. It has an unusual characteristic: its hardness varies by direction, from about 4 to 7. Because of this, pieces in matrix require careful handling.",
  },
  {
    key: "agua-marinha",
    keywords: ["agua marinha"],
    pt: "A água-marinha é a variedade azul-esverdeada do berilo, com dureza de 7,5 a 8. Quando aparece bruta, em matriz, o cristal é preso à rocha de origem, o que mostra a forma natural da pedra.",
    en: "Aquamarine is the blue-green variety of beryl, with a hardness of 7.5 to 8. When found rough, in matrix, the crystal is attached to its host rock, showing the stone's natural form.",
  },
  {
    key: "esmeralda",
    keywords: ["esmeralda"],
    pt: "A esmeralda é a variedade verde do berilo, com dureza 7,5 a 8. Em peças \"na biotita de xisto\", os cristais aparecem incrustados numa rocha rica em mica escura. Esse tipo de peça é de coleção e se aprecia pela relação entre o cristal e a rocha.",
    en: "Emerald is the green variety of beryl, with a hardness of 7.5 to 8. In pieces described as \"in biotite schist,\" the crystals appear embedded in a rock rich in dark mica. This type of piece is a collector's item, appreciated for the relationship between the crystal and the rock.",
  },
  {
    key: "obsidiana",
    keywords: ["obsidiana"],
    pt: "A obsidiana é um vidro vulcânico que se forma pelo resfriamento rápido da lava. Tem dureza em torno de 5 a 5,5. Por ser um vidro, é frágil a quedas e pancadas, e quebra em superfícies curvas de bordas afiadas. Quando polida, tem brilho intenso.",
    en: "Obsidian is a volcanic glass formed by the rapid cooling of lava. It has a hardness of around 5 to 5.5. Being a glass, it is fragile to drops and impacts, and breaks into curved surfaces with sharp edges. When polished, it has an intense shine.",
  },
  {
    key: "olho-de-tigre-falcao",
    keywords: ["olho de tigre", "olho de falcao"],
    pt: "São quartzos com fibras minerais alinhadas que produzem um efeito de brilho sedoso que se move com a luz, chamado chatoyance. O olho-de-tigre tem tons dourados a marrons e o olho-de-falcão é azul-acinzentado. Em esferas, esse efeito é bem visível.",
    en: "These are quartzes with aligned mineral fibers that produce a silky, light-moving sheen effect called chatoyancy. Tiger's eye has golden to brown tones, and hawk's eye is blue-gray. In spheres, this effect is clearly visible.",
  },
  {
    key: "sodalita",
    keywords: ["sodalita"],
    pt: "A sodalita é um mineral de azul intenso, frequentemente com veios brancos de calcita. Tem dureza 5,5 a 6. Costuma ser lapidada em esferas e obeliscos, onde se vê bem o contraste entre azul e branco.",
    en: "Sodalite is a mineral with an intense blue color, often with white calcite veins. It has a hardness of 5.5 to 6. It is often cut into spheres and obelisks, where the contrast between blue and white is clearly visible.",
  },
  // Keyword restrita a "turmalina negra"/"schorl" — decisão confirmada: o
  // texto aprovado é especificamente sobre a turmalina negra (schorl), então
  // "Turmalina Verde" e outras cores NÃO devem acionar este bloco (não há
  // texto aprovado para elas).
  {
    key: "turmalina",
    keywords: ["turmalina negra", "schorl"],
    pt: "A turmalina negra, também chamada de schorl, é a turmalina mais comum, com dureza de 7 a 7,5. Forma cristais alongados e estriados, em geral dentro de quartzo ou feldspato. É apreciada em peças de coleção pelo contraste de cor.",
    en: "Black tourmaline, also called schorl, is the most common tourmaline, with a hardness of 7 to 7.5. It forms elongated, striated crystals, generally within quartz or feldspar. It is prized in collector's pieces for its color contrast.",
  },
  {
    key: "amazonita",
    keywords: ["amazonita"],
    pt: "A amazonita é uma variedade de feldspato de cor verde a verde-azulada, com dureza 6 a 6,5. Costuma ter veios claros e pode ser polida com bom brilho.",
    en: "Amazonite is a feldspar variety with a green to blue-green color, with a hardness of 6 to 6.5. It often has light-colored veins and can be polished to a good shine.",
  },
  {
    key: "labradorita",
    keywords: ["labradorita"],
    pt: "A labradorita é um feldspato que, em certos ângulos, mostra um jogo de cores azuis, verdes e douradas dentro da pedra, chamado labradorescência. Tem dureza 6 a 6,5. O efeito aparece ao girar a peça sob a luz.",
    en: "Labradorite is a feldspar that, at certain angles, shows a play of blue, green, and golden colors within the stone, called labradorescence. It has a hardness of 6 to 6.5. The effect appears when the piece is turned under light.",
  },
  {
    key: "serpentinita",
    keywords: ["serpentinita"],
    pt: "A serpentinita é uma rocha verde, formada principalmente por minerais do grupo da serpentina. É relativamente macia, de dureza que varia de cerca de 3 a 5,5, e aceita bom polimento. Convém evitar riscos.",
    en: "Serpentinite is a green rock, formed mainly by minerals of the serpentine group. It is relatively soft, with a hardness ranging from about 3 to 5.5, and takes a good polish. Scratches should be avoided.",
  },
  {
    key: "basalto",
    keywords: ["basalto"],
    pt: "O basalto é uma rocha vulcânica escura e densa, formada pelo resfriamento da lava. Em peças polidas, mostra superfície uniforme e escura.",
    en: "Basalt is a dark, dense volcanic rock, formed by the cooling of lava. In polished pieces, it shows a uniform, dark surface.",
  },
  {
    key: "pirita",
    keywords: ["pirita"],
    pt: "A pirita é um sulfeto de ferro de brilho metálico dourado, com dureza 6 a 6,5. Pode oxidar com a umidade, então convém guardar a peça em local seco.",
    en: "Pyrite is an iron sulfide with a golden metallic luster, with a hardness of 6 to 6.5. It can oxidize with moisture, so the piece should be stored in a dry place.",
  },
  {
    key: "hematita-hematoide",
    keywords: ["hematita", "hematoide"],
    pt: "A hematita é um óxido de ferro de brilho metálico a terroso, e o quartzo hematoide é o quartzo que contém inclusões desse mineral, que dão tons avermelhados ou dourados.",
    en: "Hematite is an iron oxide with a metallic to earthy luster, and hematoid quartz is quartz that contains inclusions of this mineral, which give it reddish or golden tones.",
  },
  {
    key: "clorita-anfibolio",
    keywords: ["clorita", "anfibolio"],
    pt: "A clorita é um mineral verde, macio e escamoso, que aparece como inclusão ou revestimento do quartzo. O anfibólio forma cristais fibrosos ou alongados, em tons escuros. O pegmatito e a matriz de quartzo com turmalina e lepidolita reúnem vários desses minerais numa mesma peça.",
    en: "Chlorite is a green, soft, flaky mineral that appears as an inclusion or coating on quartz. Amphibole forms fibrous or elongated crystals, in dark tones. Pegmatite and quartz matrix with tourmaline and lepidolite bring several of these minerals together in a single piece.",
  },
  {
    key: "feldspato-pegmatito",
    keywords: ["feldspato", "pegmatito", "pegmatita"],
    pt: "Os feldspatos são minerais muito comuns, de dureza 6 a 6,5. O pegmatito é uma rocha de cristais grandes, que combina feldspato, quartzo e mica. No pegmatito gráfico, o quartzo forma desenhos que lembram escrita dentro do feldspato. Cada peça mostra uma combinação diferente de minerais.",
    en: "Feldspars are very common minerals, with a hardness of 6 to 6.5. Pegmatite is a coarse-crystal rock that combines feldspar, quartz, and mica. In graphic pegmatite, the quartz forms patterns resembling writing within the feldspar. Each piece shows a different combination of minerals.",
  },
  // `suppressedByKeys: ["esmeralda"]` — decisão minha (não pedida explicitamente
  // no texto aprovado): quando o nome já casa com "esmeralda" (texto dedicado,
  // que já menciona biotita/xisto), não repete o texto genérico de mica só
  // porque "biotita" também aparece na mesma frase (ex.: "Esmeralda na
  // Biotita de Xisto"). Ver relatório do PR para o usuário confirmar.
  {
    key: "mica-biotita-lepidolita",
    keywords: ["mica", "biotita", "lepidolita"],
    suppressedByKeys: ["esmeralda"],
    pt: "As micas formam lâminas finas e brilhantes, com dureza baixa, entre 2 e 3. A biotita é escura. A lepidolita é uma mica de cor lilás a roxa. Por serem macias e esfoliarem em camadas, convém manusear essas áreas com cuidado.",
    en: "Micas form thin, shiny sheets, with low hardness, between 2 and 3. Biotite is dark. Lepidolite is a mica with a lilac to purple color. Since they are soft and flake into layers, these areas should be handled with care.",
  },
  // Variante específica de ágata — precisa vir ANTES do "agata-generico" na
  // lista (prioridade = ordem do array) e suprimir o genérico, porque o nome
  // "ágata dendrítica" contém literalmente a palavra "ágata".
  {
    key: "agata-dendritica",
    keywords: ["agata dendritica", "agata de flor", "flor de agata"],
    pt: "Na ágata dendrítica, óxidos de ferro ou manganês formam desenhos ramificados parecidos com pequenas árvores ou samambaias. Não são fósseis nem vegetais. Na chamada ágata de flor, a sílica forma manchas que lembram pétalas. Em ambos os casos o desenho muda de peça para peça.",
    en: "In dendritic agate, iron or manganese oxides form branching patterns resembling small trees or ferns. These are not fossils or plant matter. In so-called flower agate, silica forms patches resembling petals. In both cases, the pattern changes from piece to piece.",
  },
  {
    key: "agata-generico",
    keywords: ["agata", "calcedonia"],
    suppressedByKeys: ["agata-dendritica"],
    pt: "A ágata e a calcedônia são formas microcristalinas de sílica, com dureza entre 6,5 e 7. A ágata se destaca pelas bandas concêntricas de cor; a calcedônia é mais homogênea e pode formar superfícies em cachos, chamadas de botrioidais. Em geodos e capelas, é comum que a ágata forme a borda externa e os cristais de quartzo ou ametista ocupem o interior.",
    en: "Agate and chalcedony are microcrystalline forms of silica, with a hardness between 6.5 and 7. Agate stands out for its concentric color bands; chalcedony is more homogeneous and can form clustered surfaces, called botryoidal. In geodes and cathedral geodes, agate commonly forms the outer rim while quartz or amethyst crystals occupy the interior.",
  },
  // Variantes de quartzo com inclusão visível identificada — precisam vir
  // ANTES do quartzo genérico e suprimi-lo (a palavra "quartzo" quase sempre
  // aparece junto, ex.: "Quartzo Fantasma", "Quartzo Rutilado").
  {
    key: "quartzo-inclusoes",
    keywords: ["rutilado", "fantasma", "vela", "sugar"],
    pt: "Algumas peças de quartzo trazem inclusões visíveis: agulhas de rutilo (quartzo rutilado), minerais com ferro que dão tons avermelhados ou dourados (quartzo hematoide) e camadas internas que lembram fantasmas (quartzo fantasma). Essas marcas são parte do que torna cada exemplar único e não indicam defeito.",
    en: "Some quartz pieces have visible inclusions: rutile needles (rutilated quartz), iron-bearing minerals that give reddish or golden tones (hematoid quartz), and internal layers resembling ghostly shapes (phantom quartz). These marks are part of what makes each specimen unique and are not a sign of a defect.",
  },
  {
    key: "fume-morion",
    keywords: ["fume", "morion", "moriom"],
    suppressedByKeys: ["quartzo-inclusoes"],
    pt: "O quartzo fumê varia do marrom claro ao negro, e a variedade mais escura é chamada de morion. A cor se deve à ação natural de radiação sobre o cristal. As peças em geral são resistentes, com dureza 7.",
    en: "Smoky quartz ranges from light brown to black, and the darkest variety is called morion. The color is due to the natural action of radiation on the crystal. These pieces are generally durable, with a hardness of 7.",
  },
  // Catch-all de quartzo — ÚLTIMO da lista (menor prioridade). "golden
  // healer" e "flower" não têm texto aprovado próprio (não estavam nos
  // TEXTOS APROVADOS) — mapeados aqui por serem variedades de quartzo sem
  // parágrafo dedicado; ver ressalva no relatório do PR.
  {
    key: "quartzo-generico",
    keywords: ["quartzo", "cristal de rocha", "hialino", "golden healer", "flower"],
    suppressedByKeys: ["quartzo-inclusoes", "fume-morion"],
    pt: "O quartzo é um dos minerais mais abundantes da crosta terrestre, com dureza 7. A variedade incolor e transparente é chamada de cristal de rocha ou quartzo hialino. O quartzo fumê tem tons de marrom-acinzentado a quase preto; o quartzo rosa tem cor suave, normalmente em massas translúcidas; o quartzo leitoso é esbranquiçado e semitransparente. A cor de cada variedade vem de pequenas diferenças de composição ou de inclusões microscópicas.",
    en: "Quartz is one of the most abundant minerals in the Earth's crust, with a hardness of 7. The colorless, transparent variety is called rock crystal or hyaline quartz. Smoky quartz ranges from grayish-brown to nearly black; rose quartz has a soft color, usually in translucent masses; milky quartz is whitish and semi-transparent. The color of each variety comes from small differences in composition or microscopic inclusions.",
  },
];

// Tipos de peça — os 2 primeiros campos (`keywords`/`fallback`) definem a
// prioridade em resolveEducationalBlocks: entradas SEM `fallback` são
// checadas primeiro (a de match mais à esquerda no nome vence); "bruta-
// polida" só é usada quando nenhuma outra bateu (ela descreve ACABAMENTO,
// não a forma da peça, e costuma aparecer junto de outro tipo, ex.:
// "Obelisco ... Polido").
export interface PieceTypeEntry extends EducationalEntry {
  fallback?: boolean;
}

export const pieceTypes: PieceTypeEntry[] = [
  {
    key: "capela",
    keywords: ["capela"],
    pt: "A capela é um geodo aberto ao meio, com uma cavidade revestida de cristais, cujo formato lembra um nicho. É uma peça pensada para ficar em pé e exibir o interior cristalizado. Os cristais e as bordas variam bastante de peça para peça.",
    en: "A cathedral geode is a geode split open, with a cavity lined with crystals, whose shape resembles a niche. It is a piece designed to stand upright and display its crystallized interior. The crystals and edges vary quite a bit from piece to piece.",
  },
  {
    key: "geodo",
    keywords: ["geodo"],
    pt: "O geodo é uma rocha oca por dentro, cuja cavidade é forrada de cristais. Quando aberto, mostra o interior cristalino. Cada geodo tem uma formação própria.",
    en: "A geode is a rock that is hollow inside, with a cavity lined with crystals. When opened, it reveals its crystalline interior. Each geode has its own unique formation.",
  },
  {
    key: "drusa",
    keywords: ["drusa"],
    pt: "A drusa é uma superfície coberta de pequenos cristais agrupados sobre a rocha. É valorizada pelo brilho e pela textura.",
    en: "A druse is a surface covered with small crystals clustered on the rock. It is valued for its sparkle and texture.",
  },
  {
    key: "obelisco",
    keywords: ["obelisco"],
    pt: "O obelisco é uma peça alongada e lapidada, de quatro lados e ponta, que valoriza os veios e as inclusões do mineral. Fica em pé em superfícies planas.",
    en: "An obelisk is an elongated, cut piece with four sides and a point, which highlights the mineral's veins and inclusions. It stands upright on flat surfaces.",
  },
  {
    key: "esfera-ovo",
    keywords: ["esfera", "ovo"],
    pt: "A esfera e o ovo são lapidados e polidos a partir de um bloco do mineral. Mostram as cores, os desenhos e as inclusões do material em todas as faces e são peças de decoração ou de coleção.",
    en: "Spheres and eggs are cut and polished from a block of the mineral. They show the material's colors, patterns, and inclusions on every face and are decorative or collector's pieces.",
  },
  {
    key: "ponta-matriz",
    keywords: ["ponta", "matriz"],
    pt: "A ponta é um cristal com a terminação natural preservada. A matriz é a rocha à qual os cristais estão presos, o que mostra o mineral como ele se forma na natureza.",
    en: "A point is a crystal with its natural termination preserved. A matrix is the rock to which crystals remain attached, showing the mineral as it forms in nature.",
  },
  {
    key: "coracao-arvore-chapa-escultura",
    keywords: ["coracao", "arvore", "chapa", "escultura"],
    pt: "São peças lapidadas ou montadas a partir de pedras naturais. Cada uma segue o desenho natural do material, de modo que não existem duas iguais.",
    en: "These are pieces cut or assembled from natural stones. Each one follows the material's natural pattern, so no two are alike.",
  },
  {
    key: "bruta-polida",
    keywords: ["bruta", "polida", "polido"],
    fallback: true,
    pt: "A pedra bruta é mostrada como foi extraída, com a superfície natural. A pedra polida passa por lapidação e polimento, que realçam a cor e os desenhos.",
    en: "A rough stone is shown as it was extracted, with its natural surface. A polished stone goes through cutting and polishing, which enhance its color and patterns.",
  },
];
