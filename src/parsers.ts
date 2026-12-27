/** Reads a stated balance or status from a loyalty email. Never infers one: "points earned" is not a balance. */
export interface Parsed {
  points?: number;
  status?: string;
}

const num = (s: string) => Number(s.replace(/,/g, ""));

export const PARSERS: Record<string, { from: string; parse: (text: string) => Parsed }> = {
  hyatt: {
    from: "worldofhyatt@loyalty.hyatt.com",
    parse(t) {
      const m = /\b(Lifetime Globalist|Globalist|Explorist|Discoverist|Member)\s*\|\s*([\d,]+)\s*Current Points/i.exec(t);
      return m ? { status: m[1], points: num(m[2]!) } : {};
    },
  },
  hilton: {
    from: "noreply@h5.hilton.com",
    parse(t) {
      const head = /\b(Diamond Reserve|Diamond|Gold|Silver|Member)\s+Member #\s*\d+\s*(?:\(\s*#\s*\))?\s*([\d,]+)\s*Points/i.exec(t);
      if (head) return { status: head[1], points: num(head[2]!) };
      const tier = /Current Tier[\s-]*(Diamond Reserve|Diamond|Gold|Silver|Member)\b/i.exec(t);
      const points = /Points Balance[\s-]*([\d,]+)/i.exec(t);
      return { ...(tier && { status: tier[1] }), ...(points && { points: num(points[1]!) }) };
    },
  },
  ihg: {
    from: "IHGOneRewards@mc.ihg.com",
    parse(t) {
      // The tier sits right after the sign-in link. Later mentions advertise other tiers.
      const m = /SIGN IN\s*\|\s*(Diamond Elite|Platinum Elite|Gold Elite|Silver Elite|Club)\b/i.exec(t);
      return m ? { status: m[1] } : {};
    },
  },
  citi: {
    from: "ThankYouRewards@thankyou.citi.com",
    parse(t) {
      const m = /([\d,]+)\s*Points as of \d{1,2}\/\d{1,2}\/\d{4}/i.exec(t);
      return m ? { points: num(m[1]!) } : {};
    },
  },
};

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', zwnj: "", reg: "", trade: "" };

export function emailText(body: string, isHtml: boolean): string {
  let t = body;
  if (isHtml) {
    t = t
      .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
      .replace(/&(\w+);/g, (all, n) => ENTITIES[n.toLowerCase()] ?? all);
  }
  return t
    .replace(/\(?\s*https?:\/\/\S+\s*\)?/g, " ")
    .replace(/[\u200b-\u200f\u034f\ufeff\u00ad\u00ae\u2122]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
