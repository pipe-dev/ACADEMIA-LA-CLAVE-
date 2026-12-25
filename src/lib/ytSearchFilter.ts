const COMPILATION_KEYWORDS = [
  'mix', 'megamix', 'mixes', 'compilacion', 'enganchado', 'enganchados', 'recopilacion', 'lo mejor de',
  'grandes exitos', 'mejores clasicos', 'album', 'discografia', 'playlist', 'viejitas', 'romanticos',
  'clasicos', 'exitos',
];

const toWords = (text: string) =>
  ` ${text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

/**
 * Descarta recopilatorios, que no sirven para cantar una canción. Compara palabras completas ("Remix" no es "mix")
 * y respeta las que el propio alumno escribió al buscar.
 */
export function isCompilationTitle(title: string, query: string): boolean {
  const words = toWords(title).replace(' album version ', ' ').replace(' version album ', ' ');
  const searched = toWords(query);
  return COMPILATION_KEYWORDS.some((kw) => words.includes(` ${kw} `) && !searched.includes(` ${kw} `));
}

/** Un directo no tiene duración ni se puede cantar de principio a fin */
export function isLiveStream(renderer: { badges?: { metadataBadgeRenderer?: { style?: string } }[] }): boolean {
  return Boolean(renderer.badges?.some((b) => b.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW'));
}
