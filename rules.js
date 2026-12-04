/* Castwise rules: turns Scryfall Oracle text into a small behaviour model, simulates one main phase
   for any order of steps, and generates sequencing drills from a deck.
   Assumptions (shown to the player): you have all the mana you need, the opponent does nothing,
   no blockers, and you start at 20 life unless the drill says otherwise. */
(function (root) {
  'use strict';
  const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const num = s => (s in NUM ? NUM[s] : parseInt(s, 10));
  const N = '(a|an|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)';

  // Keywords we use in the simulation, and ones that never change your own main-phase order
  const USED_KW = ['lifelink', 'double strike', 'haste', 'prowess'];
  const IGNORED_KW = ['flying', 'first strike', 'deathtouch', 'vigilance', 'trample', 'menace', 'reach', 'defender',
    'indestructible', 'flash', 'hexproof', 'shroud', 'ward', 'protection', 'hexproof from', 'changeling', 'convoke',
    'cycling', 'kicker', 'offspring', 'warp', 'flashback', 'disturb', 'plot', 'evoke', 'foretell', 'ninjutsu',
    'mutate', 'equip', 'crew', 'scry', 'surveil', 'craft', 'station', 'gift', 'impending', 'disguise', 'bargain',
    'exhaust', 'harmonize', 'mobilize', 'sneak', 'devour', 'affinity', 'improvise', 'delve', 'escape', 'eerie',
    'saddle', 'spree', 'max speed', 'start your engines!', 'landwalk', 'skulk', 'fear', 'intimidate', 'shadow'];

  /* ---------- Oracle text parser ---------- */

  function clean(text, name, aliases) {
    let t = (text || '').replace(/\s*\([^)]*\)/g, ''); // reminder text
    const names = [name];
    if (name.includes(',')) names.push(name.split(',')[0]);
    (aliases || []).forEach(a => names.push(a));
    names.sort((a, b) => b.length - a.length).forEach(n => { if (n) t = t.split(n).join('SELF'); });
    t = t.replace(/\bthis (creature|land|enchantment|artifact|token|planeswalker|permanent|card|Equipment|Aura|Vehicle)\b/gi, 'SELF');
    t = t.replace(/enters the battlefield/g, 'enters').replace(/’/g, "'").replace(/−/g, '-');
    return t.split('\n').map(s => s.trim().replace(/\.$/, '')).filter(Boolean);
  }

  // Split a line into sentences, keeping quoted text together
  function sentences(s) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i]; cur += ch;
      if (ch === '"' || ch === '“' || ch === '”') q = !q;
      if (ch === '.' && !q && (i === s.length - 1 || s[i + 1] === ' ')) { out.push(cur.trim()); cur = ''; }
    }
    if (cur.trim()) out.push(cur.trim());
    return out.map(x => x.replace(/\.$/, '').replace(/^then,? /i, ''));
  }

  function parseKeywordLine(line) {
    const parts = line.split(/,\s*/).map(p => p.trim().toLowerCase());
    if (!parts.length) return null;
    const kws = [];
    for (const p of parts) {
      const u = USED_KW.find(k => p === k);
      if (u) { kws.push(u); continue; }
      if (IGNORED_KW.some(k => p === k || p.startsWith(k + ' ') || p.startsWith(k + '—') || p.startsWith(k + ' {'))) continue;
      return null;
    }
    return kws;
  }

  // Parse one effect sentence. Returns an effect object or null.
  function parseEffect(s, ctx) {
    let m; const l = s.trim();
    if ((m = l.match(new RegExp('^you gain ' + N + ' life$', 'i')))) return { k: 'gain', n: num(m[1].toLowerCase()) };
    if ((m = l.match(new RegExp('^(?:you )?draw ' + N + ' cards?$', 'i')))) return { k: 'draw', n: num(m[1].toLowerCase()) };
    if ((m = l.match(/^(?:you )?draw a card$/i))) return { k: 'draw', n: 1 };
    if ((m = l.match(new RegExp('^put ' + N + ' \\+1/\\+1 counters? on (?:SELF|it)$', 'i')))) return { k: 'ctrSelf', n: num(m[1].toLowerCase()) };
    if ((m = l.match(new RegExp('^put ' + N + ' \\+1/\\+1 counters? on each (other )?creature you control$', 'i')))) return { k: 'ctrAll', n: num(m[1].toLowerCase()), other: !!m[2] };
    if ((m = l.match(new RegExp('^put ' + N + ' \\+1/\\+1 counters? on (?:up to one )?(?:another )?target creature(?: you control)?$', 'i')))) return { k: 'ctrTarget', n: num(m[1].toLowerCase()) };
    if ((m = l.match(new RegExp('^put ' + N + ' loyalty counters? on SELF$', 'i')))) return { k: 'loySelf', n: num(m[1].toLowerCase()) };
    if ((m = l.match(/^(?:SELF|it) gets \+(\d+)\/\+(\d+) until end of turn$/i))) return { k: 'pumpSelf', n: +m[1] };
    if (/^exile the top card of your library$/i.test(l)) return { k: 'draw', n: 1 };
    if (/^until (?:the )?end of (?:your )?(?:next )?turn, you may play that card$/i.test(l)) return { k: 'noop' };
    if ((m = l.match(/^double the number of \+1\/\+1 counters on SELF$/i))) return { k: 'dblSelf' };
    if ((m = l.match(/^(other )?creatures you control get \+(\d+)\/\+(\d+) until end of turn$/i))) return { k: 'pumpAll', n: +m[2], other: !!m[1] };
    if ((m = l.match(/^(?:up to one )?target creature(?: you control)? gets \+(\d+)\/\+(\d+)(?: and gains [a-z, ]+)? until end of turn$/i))) return { k: 'pumpTarget', n: +m[1] };
    if ((m = l.match(/^SELF deals (\d+) damage to (?:any target|target player or planeswalker|each opponent|target opponent)$/i))) return { k: 'burn', n: +m[1] };
    if ((m = l.match(/^you get an emblem with "(.*)"$/i))) {
      const st = parseStatic(m[1].replace(/\.$/, ''));
      return st ? { k: 'emblem', st } : null;
    }
    if ((m = l.match(new RegExp('^create ' + N + ' (tapped )?(\\d+)/(\\d+) ([a-z ]*?)creature tokens?(?: named ([^"]+?))?(?: with (?:"(.*)"|([a-z ,]+(?: and [a-z ]+)?)))?$', 'i')))) {
      const n = num(m[1].toLowerCase());
      const words = m[5].trim();
      const tName = m[6] ? m[6].trim() : words.replace(/^(white|blue|black|red|green|colorless|and|\s)+/gi, '').trim() + ' token';
      const tok = { name: tName, p: +m[3], t: +m[4], types: ['Creature'], subtypes: words.split(' '), token: true, kws: [], trig: [], st: [] };
      if (m[8]) tok.kws = m[8].split(/,\s*|\s+and\s+/).map(x => x.trim().toLowerCase()).filter(x => USED_KW.includes(x));
      if (m[7]) {
        const sub = parseOracle({ name: tName, oracle: m[7], types: ['Creature'] });
        tok.trig = sub.trig; tok.st = sub.st; tok.kws = tok.kws.concat(sub.kws);
      }
      return { k: 'token', n, tok, tapped: !!m[2] };
    }
    return null;
  }

  function parseEffects(text, ctx) {
    const ss = sentences(text.replace(/ and you gain/gi, '. you gain'));
    const effs = [], miss = [];
    ss.forEach(s => { const e = parseEffect(s, ctx); if (e) effs.push(e); else miss.push(s); });
    return { effs, miss };
  }

  function parseStatic(l) {
    let m;
    if ((m = l.match(/^(other )?creatures you control get \+(\d+)\/\+(\d+)$/i))) return { k: 'anthem', n: +m[2], other: !!m[1] };
    if ((m = l.match(/^([Oo]ther )?([A-Z][a-z]+)s you control get \+(\d+)\/\+(\d+)(?: and have ([a-z ]+))?$/))) {
      return { k: 'tribal', n: +m[3], other: !!m[1], sub: m[2], kw: m[5] ? m[5].trim().toLowerCase() : null };
    }
    if ((m = l.match(/^as long as you have (\d+) or more life, SELF has ([a-z ]+)$/i))) return { k: 'condKw', life: +m[1], kw: m[2].toLowerCase() };
    if ((m = l.match(/^as long as you have (\d+) or more life, SELF gets \+(\d+)\/\+(\d+)$/i))) return { k: 'condPump', life: +m[1], n: +m[2] };
    if ((m = l.match(/^as long as your life total is greater than your starting life total, SELF gets \+(\d+)\/\+(\d+)(?: and has [a-z ]+)?$/i))) return { k: 'condPump', rel: 1, n: +m[1] };
    if ((m = l.match(/^SELF gets an additional \+(\d+)\/\+(\d+) as long as your life total is at least (\d+) greater than your starting life total$/i))) return { k: 'condPump', rel: +m[3], n: +m[1] };
    return null;
  }

  // Lines that never matter for your own main-phase order
  function ignorable(l) {
    return /^\{T\}: Add/i.test(l) || /^SELF enters tapped/i.test(l) || /^\(?\{T\}, /i.test(l) && /Add \{/.test(l) ||
      /^As SELF enters, you may pay/i.test(l) || /enters tapped unless/i.test(l) ||
      /^\w+( \w+)? \{[^}]*\}/.test(l) && !/:/.test(l) || // keyword with a cost (Warp {W}, Kicker {2})
      /^Enchant /i.test(l) || /^Equip /i.test(l) || /^Ward/i.test(l) || /^Creatures your opponents control enter tapped/i.test(l);
  }

  function parseOracle(card) {
    const out = { kws: [], trig: [], st: [], spell: [], loy: [], lines: [] };
    // planeswalkers refer to themselves by their subtype ("put a loyalty counter on Ajani")
    const aliases = card.types.includes('Planeswalker') ? (card.subtypes || []) : [];
    const lines = clean(card.oracle, card.name, aliases);
    const isSpell = card.types.includes('Instant') || card.types.includes('Sorcery');
    lines.forEach(line => {
      let m, res = null;
      const mark = (status, desc) => out.lines.push({ text: line, status, desc });
      const kw = parseKeywordLine(line);
      if (kw) { out.kws.push(...kw); return mark(kw.length ? 'ok' : 'ignored', kw.length ? kw.join(', ') : ''); }
      const trig = (on, body, extra) => {
        const r = parseEffects(body, card);
        if (r.effs.length) out.trig.push(Object.assign({ on, effs: r.effs }, extra || {}));
        mark(r.effs.length ? (r.miss.length ? 'part' : 'ok') : 'no', describeTrig(on, extra, r.effs));
      };
      if ((m = line.match(/^valiant — whenever SELF becomes the target of a spell or ability you control for the first time each turn, (.*)$/i))) return trig('valiant', m[1]);
      if ((m = line.match(/^whenever you gain life(?: for the first time each turn)?, (.*)$/i))) return trig('gain', m[1], { once: /first time/i.test(line) });
      if ((m = line.match(/^whenever (SELF or )?another (nontoken )?creature( or artifact)? you control enters, (.*)$/i))) return trig('enter', m[4], { self: !!m[1], other: true, nontoken: !!m[2], art: !!m[3] });
      if ((m = line.match(/^whenever (?:a|another) (nontoken )?creature( or artifact)? (?:you control )?enters(?: under your control)?, (.*)$/i)) && !/opponent/i.test(line)) return trig('enter', m[3], { self: !/another/i.test(line), other: true, nontoken: !!m[1], art: !!m[2] });
      if ((m = line.match(/^[Ww]henever another ([A-Z][a-z]+) you control enters, (.*)$/))) return trig('enter', m[2], { self: false, other: true, sub: m[1] });
      if ((m = line.match(/^when(?:ever)? SELF enters(?: or attacks)?, (.*)$/i))) return trig('etb', m[1]);
      if ((m = line.match(new RegExp('^SELF enters with ' + N + ' \\+1/\\+1 counters? on it$', 'i')))) { out.entersWith = num(m[1].toLowerCase()); return mark('ok', 'Enters with ' + out.entersWith + ' counter(s)'); }
      if ((m = line.match(/^each other ([A-Z][a-z]+) you control enters with an additional \+1\/\+1 counter on it for each \1 you already control$/i))) { out.st.push({ k: 'tribalEnter', sub: m[1] }); return mark('ok', 'Other ' + m[1] + 's enter with extra counters'); }
      if (/^when(?:ever)? SELF dies/i.test(line) || /^whenever .* dies/i.test(line)) return mark('ignored', '');
      if (/^as long as you've lost life this turn/i.test(line)) return mark('ignored', '');
      if ((m = line.match(/^(?:landfall — )?whenever a land (?:you control )?enters(?: under your control)?, (.*)$/i))) return trig('land', m[1]);
      if ((m = line.match(/^whenever you cast a noncreature spell, (.*)$/i))) return trig('cast', m[1], { filter: 'noncreature' });
      if ((m = line.match(/^whenever you cast an instant or sorcery spell, (.*)$/i))) return trig('cast', m[1], { filter: 'instsorc' });
      if ((m = line.match(/^whenever you cast a creature spell, (.*)$/i))) return trig('cast', m[1], { filter: 'creature' });
      if ((m = line.match(/^at the beginning of your end step, (?:you )?draw a card if you(?:'ve| have) gained (\d+) or more life this turn$/i)) ||
          (m = line.match(/^at the beginning of your end step, if you(?:'ve| have) gained (\d+) or more life this turn, (?:you )?draw a card$/i))) {
        out.trig.push({ on: 'end', min: +m[1], effs: [{ k: 'draw', n: 1 }] });
        return mark('ok', 'End step: draw if you gained ' + m[1] + '+ life');
      }
      if ((m = line.match(/^at the beginning of your end step, if you gained life this turn, (.*)$/i))) {
        out.trig.push({ on: 'end', min: 1, effs: [{ k: 'bonus', n: 1 }] });
        return mark('ok', 'End step bonus if you gained any life');
      }
      if ((m = line.match(/^([+-]?\d+): (.*)$/)) && card.types.includes('Planeswalker')) {
        const r = parseEffects(m[2], card);
        out.loy.push({ cost: +m[1], text: m[2], effs: r.effs, ok: r.effs.length > 0 && !r.miss.length });
        return mark(r.effs.length ? (r.miss.length ? 'part' : 'ok') : 'no', 'Loyalty ' + m[1]);
      }
      if (/^whenever a creature an opponent controls enters/i.test(line)) return mark('ignored', '');
      {
        const ss = sentences(line).map(parseStatic);
        if (ss.some(Boolean)) { ss.filter(Boolean).forEach(x => out.st.push(x)); return mark(ss.every(Boolean) ? 'ok' : 'part', ss.filter(Boolean).map(describeStatic).join(', ')); }
      }
      // Elenda-style partial statics we only half understand
      if (/^as long as/i.test(line)) return mark('no', '');
      if (isSpell) {
        const r = parseEffects(line, card);
        if (r.effs.length) { out.spell.push(...r.effs); return mark(r.miss.length ? 'part' : 'ok', r.effs.map(describeEff).join(', ')); }
        return mark('no', '');
      }
      if (ignorable(line)) return mark('ignored', '');
      mark('no', '');
    });
    return out;
  }

  function describeEff(e) {
    switch (e.k) {
      case 'gain': return 'gain ' + e.n + ' life';
      case 'draw': return 'draw ' + e.n;
      case 'ctrSelf': return '+' + e.n + '/+' + e.n + ' counter on itself';
      case 'ctrAll': return '+1/+1 counters on your creatures';
      case 'ctrTarget': return '+1/+1 counter on a creature';
      case 'loySelf': return 'loyalty counter';
      case 'pumpSelf': return '+' + e.n + '/+' + e.n + ' this turn';
      case 'pumpAll': return 'team pump';
      case 'pumpTarget': return 'pump a creature';
      case 'emblem': return 'emblem';
      case 'dblSelf': return 'double its counters';
      case 'token': return 'make ' + e.n + ' ' + e.tok.name;
      case 'bonus': return 'bonus';
      case 'noop': return 'play it this turn';
      case 'burn': return e.n + ' damage to your opponent';
    }
    return e.k;
  }
  function describeTrig(on, x, effs) {
    const w = { gain: 'When you gain life', enter: x && x.sub ? 'When another ' + x.sub + ' enters' : x && x.self ? 'When it or another creature enters' : 'When another creature enters', etb: 'When it enters',
      land: 'Landfall', valiant: 'Valiant', cast: 'When you cast a spell', end: 'End step' }[on] || on;
    return w + ': ' + effs.map(describeEff).join(', ');
  }
  function describeStatic(s) {
    if (s.k === 'anthem') return (s.other ? 'Other creatures' : 'Creatures') + ' +' + s.n + '/+' + s.n;
    if (s.k === 'tribal') return (s.other ? 'Other ' : '') + s.sub + 's +' + s.n + '/+' + s.n + (s.kw ? ', ' + s.kw : '');
    if (s.k === 'condKw') return s.kw + ' at ' + s.life + '+ life';
    if (s.k === 'condPump') return '+' + s.n + '/+' + s.n + (s.rel ? ' when ' + s.rel + '+ above starting life' : ' at ' + s.life + '+ life');
    return s.k;
  }

  // Build a model from a Scryfall card object
  function model(sf) {
    const face = sf.card_faces && !sf.oracle_text ? sf.card_faces[0] : sf;
    const typeLine = face.type_line || sf.type_line || '';
    const [left, right] = typeLine.split(' — ');
    const types = left.split(' ').filter(w => ['Creature', 'Land', 'Instant', 'Sorcery', 'Enchantment', 'Artifact', 'Planeswalker', 'Battle', 'Kindred'].includes(w));
    const c = {
      name: face.name || sf.name, fullName: sf.name, types, subtypes: right ? right.split(' ') : [],
      legendary: /Legendary/.test(left), oracle: face.oracle_text || '', cost: face.mana_cost || '',
      mv: sf.cmc || 0, p: parseInt(face.power, 10) || 0, t: parseInt(face.toughness, 10) || 0,
      loyalty: parseInt(face.loyalty, 10) || 0,
      img: (face.image_uris || sf.image_uris || {}).normal || '', art: (face.image_uris || sf.image_uris || {}).art_crop || '',
      uri: sf.scryfall_uri || ''
    };
    Object.assign(c, parseOracle(c));
    const relevant = c.lines.filter(l => l.status === 'ok' || l.status === 'part').length;
    const unknown = c.lines.filter(l => l.status === 'no' || l.status === 'part').length;
    c.isCreature = types.includes('Creature');
    c.isLand = types.includes('Land');
    c.isPerm = !types.includes('Instant') && !types.includes('Sorcery');
    // A creature is always useful in a drill: its arrival triggers "another creature enters" effects
    c.usable = relevant > 0 || c.isCreature;
    c.status = relevant === 0 ? (c.isCreature ? 'body' : 'none') : unknown ? 'part' : 'ok';
    return c;
  }

  /* ---------- Simulation ---------- */

  function newState(board, life) {
    const st = { life: life || 20, start: 20, gained: 0, gainEvents: 0, dmg: 0, draws: 0, bonus: 0, perms: [], ok: true,
      log: [], emblems: [], usedPW: new Set(), landPlayed: false, attacked: false, onceGain: new Set(), uid: 0 };
    (board || []).forEach(b => st.perms.push(mkPerm(st, b.card, { sick: false, counters: b.counters || 0, loyalty: b.loyalty })));
    return st;
  }
  function mkPerm(st, card, o) {
    return { uid: ++st.uid, card, counters: o.counters || 0, loyalty: card.types.includes('Planeswalker') ? (o.loyalty != null ? o.loyalty : card.loyalty) : 0,
      temp: 0, sick: o.sick !== false && !card.kws.includes('haste') };
  }
  const short = n => n.split(',')[0];
  const creatures = st => st.perms.filter(p => p.card.types.includes('Creature'));

  function statics(st) {
    const out = [];
    st.perms.forEach(p => p.card.st.forEach(s => out.push({ s, src: p })));
    st.emblems.forEach(s => out.push({ s, src: null }));
    return out;
  }
  function power(st, p) {
    let n = p.card.p + p.counters + p.temp;
    statics(st).forEach(({ s, src }) => {
      if (s.k === 'anthem' && !(s.other && src === p)) n += s.n;
      if (s.k === 'tribal' && !(s.other && src === p) && p.card.subtypes.includes(s.sub)) n += s.n;
      if (s.k === 'condPump' && src === p && (s.rel ? st.life >= st.start + s.rel : st.life >= s.life)) n += s.n;
    });
    return n;
  }
  function hasKw(st, p, kw) {
    if (p.card.kws.includes(kw)) return true;
    return statics(st).some(({ s, src }) =>
      (s.k === 'tribal' && s.kw === kw && !(s.other && src === p) && p.card.subtypes.includes(s.sub)) ||
      (s.k === 'condKw' && src === p && s.kw === kw && st.life >= s.life));
  }

  // Stack of pending triggers; new triggers go on top
  function push(st, src, trig, ctx) { st.stack.push({ src, trig, ctx }); }
  function resolveAll(st) {
    while (st.stack.length && st.ok) {
      const it = st.stack.pop();
      if (it.fn) { it.fn(); continue; }
      if (it.src && !st.perms.includes(it.src) && it.trig.on !== 'etb') continue; // source left
      it.trig.effs.forEach(e => doEffect(st, e, it.src, it.ctx));
    }
  }
  function gain(st, n, why) {
    if (n <= 0) return;
    st.life += n; st.gained += n; st.gainEvents++;
    st.log.push(`+${n} life from ${why} (now ${st.life})`);
    const trigs = [];
    st.perms.forEach(p => p.card.trig.forEach(t => {
      if (t.on !== 'gain') return;
      if (t.once) { if (st.onceGain.has(p.uid)) return; st.onceGain.add(p.uid); }
      trigs.push([p, t]);
    }));
    trigs.reverse().forEach(([p, t]) => push(st, p, t));
  }
  function bestTarget(st) {
    const cs = creatures(st);
    if (!cs.length) return null;
    return cs.slice().sort((a, b) => (a.sick - b.sick) || (power(st, b) - power(st, a)))[0];
  }
  function targeted(st, t) {
    st.valiant = st.valiant || new Set();
    if (st.valiant.has(t.uid)) return;
    const v = t.card.trig.filter(x => x.on === 'valiant');
    if (v.length) { st.valiant.add(t.uid); v.forEach(x => push(st, t, x)); }
  }
  function doEffect(st, e, src, ctx) {
    const who = src ? short(src.card.name) : ctx && ctx.name ? short(ctx.name) : 'spell';
    switch (e.k) {
      case 'gain': return gain(st, e.n, who);
      case 'draw': st.draws += e.n; st.log.push(`${who}: draw ${e.n}`); return;
      case 'bonus': st.bonus += e.n; return;
      case 'noop': return;
      case 'burn': st.dmg += e.n; st.log.push(`${who} deals ${e.n} to your opponent`); return;
      case 'ctrSelf': if (src) { src.counters += e.n; st.log.push(`${who} gets +${e.n}/+${e.n} counter (${power(st, src)} power)`); } return;
      case 'ctrAll': creatures(st).forEach(p => { if (!(e.other && p === src)) p.counters += e.n; }); st.log.push(`${who}: +1/+1 counters on your team`); return;
      case 'ctrTarget': { const t = bestTarget(st); if (t) { targeted(st, t); t.counters += e.n; st.log.push(`${who}: counter on ${short(t.card.name)}`); } return; }
      case 'loySelf': if (src) src.loyalty += e.n; return;
      case 'dblSelf': if (src) { src.counters *= 2; st.log.push(`${who} doubles its counters (${power(st, src)} power)`); } return;
      case 'pumpSelf': if (src) src.temp += e.n; return;
      case 'pumpAll': creatures(st).forEach(p => { if (!(e.other && p === src)) p.temp += e.n; }); return;
      case 'pumpTarget': { const t = bestTarget(st); if (t) { targeted(st, t); t.temp += e.n; st.log.push(`${who}: +${e.n}/+${e.n} on ${short(t.card.name)}`); } return; }
      case 'emblem': st.emblems.push(e.st); st.log.push(`Emblem: ${describeStatic(e.st)}`); return;
      case 'token':
        for (let i = 0; i < e.n; i++) enter(st, mkPerm(st, e.tok, { sick: true }), `token ${e.tok.name}`);
        return;
    }
  }
  function enter(st, perm, label) {
    const c0 = perm.card;
    perm.counters += c0.entersWith || 0;
    st.perms.forEach(p => p.card.st.forEach(s => {
      if (s.k === 'tribalEnter' && p !== perm && c0.subtypes.includes(s.sub)) perm.counters += st.perms.filter(q => q.card.subtypes.includes(s.sub)).length;
    }));
    st.perms.push(perm);
    st.log.push(`${label || short(perm.card.name)} enters`);
    const c = perm.card;
    const trigs = [];
    c.trig.forEach(t => { if (t.on === 'etb') trigs.push([perm, t]); });
    if (c.types.includes('Creature') || c.types.includes('Artifact')) {
      st.perms.forEach(p => p.card.trig.forEach(t => {
        if (t.on !== 'enter') return;
        if (!c.types.includes('Creature') && !(t.art && c.types.includes('Artifact'))) return;
        if (t.nontoken && c.token) return;
        if (t.sub && !c.subtypes.includes(t.sub)) return;
        if (p === perm ? !t.self : !t.other) return;
        trigs.push([p, t]);
      }));
    }
    if (c.types.includes('Land')) st.perms.forEach(p => p.card.trig.forEach(t => { if (t.on === 'land') trigs.push([p, t]); }));
    trigs.reverse().forEach(([p, t]) => push(st, p, t));
  }

  // Steps: {k:'cast', card} {k:'land', card} {k:'loy', card, i} {k:'attack'}
  function apply(st, s) {
    st.stack = [];
    if (s.k === 'land') {
      if (st.landPlayed) { st.ok = false; return; }
      st.landPlayed = true;
      enter(st, mkPerm(st, s.card, { sick: false }));
    } else if (s.k === 'cast') {
      const c = s.card;
      if (c.legendary && st.perms.some(p => p.card.name === c.name)) { st.ok = false; return; }
      if (c.isPerm) st.stack.push({ fn: () => enter(st, mkPerm(st, c, { sick: true })) });
      else st.stack.push({ fn: () => { st.log.push(`${short(c.name)} resolves`); c.spell.forEach(e => doEffect(st, e, null, c)); } });
      const kind = c.isCreature ? 'creature' : 'noncreature';
      const trigs = [];
      st.perms.forEach(p => {
        if (kind === 'noncreature' && p.card.kws.includes('prowess')) trigs.push([p, { on: 'cast', effs: [{ k: 'pumpSelf', n: 1 }] }]);
        p.card.trig.forEach(t => {
          if (t.on !== 'cast') return;
          if (t.filter === kind || (t.filter === 'instsorc' && !c.isPerm)) trigs.push([p, t]);
        });
      });
      trigs.reverse().forEach(([p, t]) => push(st, p, t));
    } else if (s.k === 'loy') {
      const pw = st.perms.find(p => p.card === s.card);
      const ab = s.card.loy[s.i];
      if (!pw || st.usedPW.has(pw.uid) || pw.loyalty + ab.cost < 0) { st.ok = false; return; }
      st.usedPW.add(pw.uid);
      pw.loyalty += ab.cost;
      st.log.push(`${short(pw.card.name)} ${ab.cost > 0 ? '+' : ''}${ab.cost} (loyalty ${pw.loyalty})`);
      const died = pw.loyalty <= 0;
      if (died) { st.perms.splice(st.perms.indexOf(pw), 1); st.pwDied = short(pw.card.name); st.log.push(`${short(pw.card.name)} dies`); }
      st.stack.push({ fn: () => ab.effs.forEach(e => doEffect(st, e, died ? null : pw, s.card)) });
    } else if (s.k === 'attack') {
      if (st.attacked) { st.ok = false; return; }
      st.attacked = true;
      const atk = creatures(st).filter(p => !p.sick);
      if (!atk.length) { st.ok = false; return; }
      const strike = list => {
        let ll = 0, d = 0;
        list.forEach(p => { const n = Math.max(0, power(st, p)); d += n; if (hasKw(st, p, 'lifelink')) ll += n; });
        st.dmg += d; st.log.push(`Combat: ${d} damage`);
        if (ll) gain(st, ll, 'lifelink'); // simultaneous lifelink is one life-gain event
        resolveAll(st);
      };
      const ds = atk.filter(p => hasKw(st, p, 'double strike'));
      if (ds.length) strike(ds);
      strike(atk);
      return;
    }
    resolveAll(st);
  }

  function endStep(st) {
    st.stack = [];
    st.perms.forEach(p => p.card.trig.forEach(t => {
      if (t.on === 'end' && st.gained >= t.min) t.effs.forEach(e => doEffect(st, e, p));
    }));
  }

  function run(d, order) {
    const st = newState(d.board, d.life);
    for (const s of order) { apply(st, s); if (!st.ok) break; }
    if (st.ok) endStep(st);
    let score = st.gained + st.dmg + st.draws * 2 + st.bonus;
    st.perms.forEach(p => { score += p.counters + p.loyalty; });
    score += st.emblems.length * 3;
    st.score = st.ok ? score : -1e9;
    return st;
  }

  function permutations(a) {
    if (a.length <= 1) return [a.slice()];
    const out = [];
    a.forEach((x, i) => permutations(a.slice(0, i).concat(a.slice(i + 1))).forEach(p => out.push([x].concat(p))));
    return out;
  }
  function solve(d) {
    let top = -1e9, best = [], valid = 0, worst = 1e9;
    permutations(d.hand.map((_, i) => i)).forEach(p => {
      const sc = run(d, p.map(i => d.hand[i])).score;
      if (sc < -1e8) return;
      valid++;
      if (sc < worst) worst = sc;
      if (sc > top) { top = sc; best = [p]; } else if (sc === top) best.push(p);
    });
    return { score: top, best, valid, worst };
  }

  function summary(st) {
    const bits = [];
    st.perms.forEach(p => {
      if (p.card.types.includes('Planeswalker')) bits.push(`${short(p.card.name)} at ${p.loyalty}`);
      else if (p.counters) bits.push(`${short(p.card.name)} ${power(st, p)}/${p.card.t + p.counters + (power(st, p) - p.card.p - p.counters - p.temp)}`);
    });
    bits.push(`+${st.gained} life (${st.life})`);
    if (st.dmg) bits.push(`${st.dmg} damage`);
    if (st.draws) bits.push(`draw ${st.draws}`);
    if (st.emblems.length) bits.push('emblem');
    if (st.pwDied) bits.push(`${st.pwDied} died`);
    return bits;
  }

  /* ---------- Drill generator ---------- */

  function rand(n) { return Math.floor(Math.random() * n); }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  function stepKey(s) { return s.k + ':' + (s.card ? s.card.name : '') + ':' + (s.i != null ? s.i : ''); }

  // cards: array of models (one per distinct card name). k: number of steps.
  function makeDrill(cards, k, tries) {
    // Plain lands matter when something has landfall; any spell matters when something has prowess or cast triggers
    const landfall = cards.some(c => c.trig.some(t => t.on === 'land'));
    const castTrig = cards.some(c => c.kws.includes('prowess') || c.trig.some(t => t.on === 'cast'));
    const pool = cards.filter(c => c.usable || (landfall && c.isLand) || (castTrig && !c.isLand && !c.isCreature));
    const lands = pool.filter(c => c.isLand);
    const spells = pool.filter(c => !c.isLand);
    const boardable = pool.filter(c => c.isPerm && !c.isLand && (c.trig.length || c.st.length || c.loy.length || c.isCreature));
    if (spells.length < 2) return null;
    let bestFound = null;
    for (let t = 0; t < (tries || 400); t++) {
      const board = [];
      const nb = rand(3) - (k >= 4 ? 1 : 0);
      const taken = new Set();
      for (let i = 0; i < nb && boardable.length; i++) {
        const c = boardable[rand(boardable.length)];
        if (c.legendary && taken.has(c.name)) continue;
        taken.add(c.name);
        board.push({ card: c, counters: 0, loyalty: c.types.includes('Planeswalker') ? c.loyalty + rand(3) : undefined });
      }
      const hand = [];
      const keys = new Set();
      let guard = 0;
      while (hand.length < k && guard++ < 50) {
        const r = Math.random();
        let s;
        const pwsAvail = board.map(b => b.card).concat(hand.filter(h => h.k === 'cast').map(h => h.card)).filter(c => c.loy && c.loy.some(a => a.ok));
        if (r < 0.15 && lands.length && !hand.some(h => h.k === 'land')) s = { k: 'land', card: lands[rand(lands.length)] };
        else if (r < 0.3 && pwsAvail.length) {
          const c = pwsAvail[rand(pwsAvail.length)];
          if (hand.some(h => h.k === 'loy' && h.card === c)) continue;
          const opts = c.loy.map((a, i) => i).filter(i => c.loy[i].ok);
          s = { k: 'loy', card: c, i: opts[rand(opts.length)] };
        } else if (r < 0.4 && (board.some(b => b.card.isCreature) || hand.some(h => h.card && h.card.kws.includes('haste')))) {
          if (hand.some(h => h.k === 'attack')) continue;
          s = { k: 'attack' };
        } else {
          const c = spells[rand(spells.length)];
          if (c.legendary && (taken.has(c.name) || hand.some(h => h.card === c))) continue;
          s = { k: 'cast', card: c };
        }
        const key = stepKey(s) + (s.k === 'cast' ? hand.filter(h => h.card === s.card).length : '');
        if (keys.has(key)) continue;
        keys.add(key); hand.push(s);
      }
      if (hand.length < k) continue;
      const d = { board, hand, life: 20 };
      const sol = solve(d);
      if (sol.valid < 2 || sol.score <= sol.worst) continue;
      const share = sol.best.length / sol.valid;
      // order must matter: most orders should be wrong
      const quality = (1 - share) + Math.min(sol.score - sol.worst, 6) / 12;
      if (share > 0.5) continue;
      if (!bestFound || quality > bestFound.q) bestFound = { d, sol, q: quality };
      if (quality > 0.9 || t > 60 && bestFound) break;
    }
    if (!bestFound) return null;
    shuffle(bestFound.d.hand);
    bestFound.d.sol = solve(bestFound.d);
    return bestFound.d;
  }

  /* ---------- Decklist parsing ---------- */

  function parseDecklist(text) {
    const out = []; let section = 'Deck';
    text.split(/\r?\n/).forEach(raw => {
      const line = raw.trim();
      if (!line) return;
      if (/^(deck|main ?deck|commander|companion|sideboard|maybeboard|about)$/i.test(line)) { section = line; return; }
      if (/^name /i.test(line)) return;
      const m = line.match(/^(\d+)x?\s+(.+?)(?:\s+\(([A-Z0-9]{2,6})\)(?:\s+[\w-]+)?)?\s*(?:\*F\*)?$/);
      if (!m) return;
      if (/sideboard|maybeboard/i.test(section)) return;
      let name = m[2].trim().replace(/\s*\/\/?\s*.*$/, n => (n.includes('//') ? n : '')); // keep split cards
      out.push({ count: +m[1], name: name.split(' // ')[0].trim(), set: m[3] || '' });
    });
    return out;
  }

  root.CW = { model, parseOracle, run, solve, summary, makeDrill, parseDecklist, power, describeEff, stepKey, permutations };
})(typeof window !== 'undefined' ? window : globalThis);
