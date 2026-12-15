import { BILINGUAL_CONTENT, type Lang } from "./config";

// Every Carlos-facing template lives here (ES + EN). All of it is sent
// through guardText() in bot.ts. Variants depend on the Instagram lane flag.

export type Platform = "instagram" | "tiktok" | "youtube" | "all";

export type Idea = {
  film: string;
  screen_es?: string;
  screen_en: string;
  caption_es?: string;
  caption_en: string;
  song: string;
};

export type NumbersData = {
  spotify: { v: number; d: number };
  instagram: { v: number; d: number };
  tiktok: { v: number; d: number };
  song: { label: string; plays: number; days: number } | null;
  /** Spotify monthly listeners; null when there is no value from the last 14 days. */
  listeners: number | null;
};

export const KEYBOARD_LABELS = {
  numbers: "My numbers",
  idea: "Give me an idea",
  posted: "I posted"
} as const;

/** Labels typed by Carlos that map to the three buttons (accent-insensitive). */
export const BUTTON_ALIASES: Record<keyof typeof KEYBOARD_LABELS, string[]> = {
  numbers: ["my numbers", "mis numeros"],
  idea: ["give me an idea", "dame una idea"],
  posted: ["i posted", "ya publique"]
};

export const n = (v: number) => Math.round(v).toLocaleString("en-US");

function arrow(d: number): string {
  if (d > 0) return ` (↑${n(d)})`;
  if (d < 0) return ` (↓${n(-d)})`;
  return "";
}

// Metric names in plain words. Read-only mentions of the Instagram follower
// count are the only place that word may appear while the lane is off.
export const METRIC_LABEL: Record<Lang, Record<string, string>> = {
  en: {
    spotify_followers: "Spotify followers",
    instagram_followers: "Instagram followers",
    tiktok_followers: "TikTok followers",
    youtube_subs: "YouTube subscribers",
    spotify_monthly_listeners: "people listening monthly on Spotify",
    song_plays: "plays"
  },
  es: {
    spotify_followers: "seguidores en Spotify",
    instagram_followers: "seguidores en Instagram",
    tiktok_followers: "seguidores en TikTok",
    youtube_subs: "suscriptores en YouTube",
    spotify_monthly_listeners: "personas que te escuchan al mes en Spotify",
    song_plays: "reproducciones"
  }
};

export function buildCopy(
  lang: Lang,
  ig: boolean,
  bilingual: boolean = BILINGUAL_CONTENT
) {
  const es = lang === "es";
  const p = (en: string, sp: string) => (es ? sp : en);

  const platformLabels: Partial<Record<Platform, string>> = {
    ...(ig ? { instagram: "Instagram" } : {}),
    tiktok: "TikTok",
    youtube: "YouTube",
    all: ig ? p("All three", "Las tres") : p("Both", "Ambas")
  };
  const platformOrder: Platform[] = ig
    ? ["instagram", "tiktok", "youtube", "all"]
    : ["tiktok", "youtube", "all"];

  const tiny = ig
    ? [
        p(
          "Put 5 seconds of what you're doing right now on your Story today.",
          "Sube hoy a tu Story 5 segundos de lo que estás haciendo."
        ),
        p(
          "A quick clip of the studio makes a good Story today.",
          "Un clip rápido del estudio sirve de Story hoy."
        ),
        p(
          "Show a lyric on screen for a few seconds, that's a Story.",
          "Pon una frase de tu letra en pantalla unos segundos, eso es un Story."
        )
      ]
    : [
        p(
          "Film 5 seconds of what you're doing right now. That's a TikTok.",
          "Graba 5 segundos de lo que estás haciendo. Eso es un TikTok."
        ),
        p(
          "A quick clip of the studio works great for TikTok or YouTube Shorts.",
          "Un clip rápido del estudio va perfecto para TikTok o YouTube Shorts."
        ),
        p(
          "Show a lyric on screen for a few seconds, that's a short video.",
          "Pon una frase de tu letra en pantalla unos segundos, eso es un video corto."
        )
      ];

  return {
    lang,
    ig,
    intro: p(
      "Hey Carlos, I'm your music helper. Three things I do:\nshow your numbers, give you video ideas, and keep track of posts.\nTap a button below or just talk to me, voice notes work too.",
      "Hola Carlos, soy tu ayudante de música. Hago tres cosas:\nmuestro tus números, te doy ideas de videos y llevo la cuenta de tus videos.\nToca un botón o háblame, también sirven las notas de voz."
    ),
    startHint: p("Tap a button below.", "Toca un botón aquí abajo."),
    didntCatch: p(
      "I didn't catch that. Try again or tap a button.",
      "No te entendí. Intenta otra vez o toca un botón."
    ),
    siteQueued: p(
      "Got it, I'm passing that to the website builder. I'll tell you when it's done.",
      "Listo, se lo paso a quien arma la web. Te aviso cuando esté."
    ),
    askPlatform: p("Where did you post?", "¿Dónde publicaste?"),
    nice: (count: number) =>
      p(
        `Nice. That's ${count} this week.`,
        `Muy bien. Van ${count} esta semana.`
      ),
    ownedByHim: p(
      "That one's all yours, I'll stay out of it.",
      "Eso es todo tuyo, yo no me meto."
    ),
    platformLabels,
    platformOrder,
    yes: p("Yes", "Sí"),
    no: p("No", "No"),
    later: p("Later", "Luego"),
    notYet: p("Not yet", "Todavía no"),
    notToday: p("Not today", "Hoy no"),
    anotherOne: p("Another one", "Otra"),
    mutedAck: p("Got it, quiet for 24 hours.", "Listo, silencio por 24 horas."),
    okAck: p("No problem.", "Sin problema."),
    wedAsk: p("Posted anything this week?", "¿Publicaste algo esta semana?"),
    fridayAsk: p(
      "Send me a screenshot of your Spotify for Artists home screen when you get a sec.",
      "Mándame una captura de tu pantalla de inicio de Spotify for Artists cuando puedas."
    ),
    tiny,
    thumbs: "👍",
    playsAsk: (title: string) =>
      title
        ? p(
            `How many plays does ${title} have now? Send the number or a screenshot.`,
            `¿Cuántas reproducciones tiene ${title} ahora? Mándame el número o una captura.`
          )
        : p(
            "How many plays does your new song have now? Send the number or a screenshot.",
            "¿Cuántas reproducciones tiene tu canción nueva ahora? Mándame el número o una captura."
          ),
    playsSaved: p("Got it, saved.", "Listo, guardado."),
    setupFace: p(
      "OK showing your face in videos, even for 2 seconds?",
      "¿Te late salir en tus videos, aunque sea 2 segundos?"
    ),
    setupMs: p(
      "Are you allowed to say your music was in the Microsoft ads?",
      "¿Puedes decir que tu música salió en los anuncios de Microsoft?"
    ),
    thanks: p("Thanks, noted.", "Gracias, anotado."),
    readback: (num: string, label: string) =>
      p(
        `Got it: ${num} ${label}. Right?`,
        `Listo: ${num} ${label}. ¿Es correcto?`
      ),
    saved: p("Saved.", "Guardado."),
    notSaved: p("OK, I won't save it.", "Ok, no lo guardo."),
    savedMetric: (num: string, label: string) =>
      p(`Saved: ${num} ${label}.`, `Guardado: ${num} ${label}.`),
    postingIsYours: p(
      "Posting is all yours, but I can write you a caption to paste. Want one?",
      "Publicar es cosa tuya, pero te puedo escribir un caption para pegar. ¿Lo quieres?"
    ),
    newSong: (when: string) =>
      p(
        `Nice, new song${when ? ` on ${when}` : ""}! Tap as you go:`,
        `¡Qué bien, canción nueva${when ? ` el ${when}` : ""}! Toca según avances:`
      ),
    checklist: [
      p("Pin it on your Spotify profile", "Fíjala en tu perfil de Spotify"),
      p(
        "Post one clip of the best 15 seconds",
        "Sube un clip de los mejores 15 segundos"
      ),
      p("Send Joe the DistroKid link", "Mándale a Joe el link de DistroKid")
    ],
    tipAsk: p(
      "Fridays get more people hearing it. Want Friday instead?",
      "Los viernes más gente la escucha. ¿La quieres el viernes?"
    ),
    tipYes: p("Good call, I'll note Friday.", "Buena idea, anoto el viernes."),
    tipNo: p("OK, your day it is.", "Ok, tu día entonces."),
    goal: (a: string) =>
      p(`Next goal, by Feb 9: ${a}`, `Próxima meta, para el 9 de feb: ${a}`),
    ideaFallbacks: ideaFallbacks(ig),
    formatIdea: (i: Idea) =>
      bilingual
        ? [
            `🎬 ${i.film} (🎵 ${i.song})`,
            `${p("On screen", "En pantalla")}: "${i.screen_es ?? i.screen_en}" / "${i.screen_en}"`,
            `Caption: ${es ? (i.caption_es ?? i.caption_en) : i.caption_en}`
          ].join("\n")
        : [
            `🎬 ${i.film} (🎵 ${i.song})`,
            `On screen: "${i.screen_en}"`,
            `Caption: ${i.caption_en}`
          ].join("\n"),
    formatMedia: (cap: { es?: string; en: string; song: string }) =>
      !bilingual
        ? ig
          ? `${cap.en} (🎵 ${cap.song})\n${buildMediaIg(es)}`
          : `${cap.en}\n${p(
              `🎵 ${cap.song}. Paste the caption with your clip on TikTok or YouTube Shorts if you like.`,
              `🎵 ${cap.song}. Pega el caption con tu clip en TikTok o YouTube Shorts si quieres.`
            )}`
        : ig
          ? `ES: ${cap.es}\nEN: ${cap.en} (🎵 ${cap.song})\n${buildMediaIg(es)}`
          : `ES: ${cap.es}\nEN: ${cap.en}\n${p(
              `🎵 ${cap.song}. Paste the caption with your clip on TikTok or YouTube Shorts if you like.`,
              `🎵 ${cap.song}. Pega el caption con tu clip en TikTok o YouTube Shorts si quieres.`
            )}`,
    numbersFull: (d: NumbersData) => {
      const L = [
        `${p("Spotify followers", "Seguidores en Spotify")}: ${n(d.spotify.v)}${arrow(d.spotify.d)}${
          d.listeners === null
            ? ""
            : ` · ${n(d.listeners)} ${p("listening monthly", "te escuchan al mes")}`
        }`,
        `Instagram: ${n(d.instagram.v)}${arrow(d.instagram.d)}`,
        `TikTok: ${n(d.tiktok.v)}${arrow(d.tiktok.d)}`
      ];
      if (d.song)
        L.push(
          `${d.song.label || p("New song", "Canción nueva")}: ${n(d.song.plays)} ${p("plays in", "reproducciones en")} ${d.song.days} ${p("days", "días")}`
        );
      return L.join("\n");
    },
    numbersCompact: (d: NumbersData) =>
      [
        `Spotify ${n(d.spotify.v)}${arrow(d.spotify.d)} · Instagram ${n(d.instagram.v)}${arrow(d.instagram.d)}`,
        `TikTok ${n(d.tiktok.v)}${arrow(d.tiktok.d)}${d.song ? ` · ${p("New song", "Canción nueva")} ${n(d.song.plays)}` : ""}`
      ].join("\n")
  };
}

function buildMediaIg(es: boolean): string {
  return es
    ? "Si quieres, sube este mismo clip como Reel y en TikTok. Aquí tienes un caption para pegar."
    : "If you want, post this same clip as a Reel and on TikTok. Here's a caption you can paste.";
}

function ideaFallbacks(ig: boolean): Idea[] {
  const where = ig ? "your Story" : "TikTok or YouTube Shorts";
  return [
    {
      film: `Film the studio for 10 seconds with the song playing, for ${where}`,
      screen_es: "Así suena por dentro",
      screen_en: "This is how it sounds inside",
      caption_es: "Directo del estudio 🎶",
      caption_en: "Straight from the studio 🎶",
      song: "No Vengas A llorar"
    },
    {
      film: `Sing the chorus to the camera, one take, for ${where}`,
      screen_es: "¿Te la sabes?",
      screen_en: "Do you know it?",
      caption_es: "Cántala conmigo",
      caption_en: "Sing it with me",
      song: "Cadena"
    },
    {
      film: `Show a lyric on screen over a clip of your day, for ${where}`,
      screen_es: "Esta línea es para ti",
      screen_en: "This line is for you",
      caption_es: "Para quien lo necesite",
      caption_en: "For whoever needs it",
      song: "Almohada"
    }
  ];
}

export type Copy = ReturnType<typeof buildCopy>;
