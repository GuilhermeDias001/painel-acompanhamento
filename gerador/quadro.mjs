// Quadro do dia real (aba dd-mm-aaaa do Nova Operação) e histórico para a sugestão por lâmpada.
// Pedido do ENG-A/Guilherme 06/10. Colunas achadas pelo CABEÇALHO (o layout das abas mudou 3 vezes).
// Valor entra a partir de 06/10 (Guilherme: o valor é visto na hora do pagamento, todos podem editar).
// NUNCA lê Chave Pix.
const txt = (v) => (v == null ? '' : String(v)).trim();
const semAcento = (s) => txt(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const letra = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const hhmm = (v) => { if (typeof v !== 'number') return txt(v); const m = Math.round((v % 1) * 1440); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
export const nomeDaAba = (d) => `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
export const dataDaAba = (nome) => { const m = /^(\d\d)-(\d\d)-(\d{4})$/.exec(nome); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

// Lê uma aba de dia e devolve as linhas que têm loja (cada linha com `valor` numérico ou null). `ler(aba, 'A1:Z1')` -> matriz de valores.
export async function lerDia(ler, aba, ate = 300) {
  let cab;
  try { cab = (await ler(aba, 'A1:AB1'))[0]; } catch { return null; }
  const idx = {}; // título normalizado -> lista de colunas (títulos repetem: SAIDA, SALDO)
  cab.forEach((t, i) => { const k = semAcento(t); if (k) (idx[k] ||= []).push(i); });
  const um = (k) => idx[k]?.[0] ?? -1;
  const colab = um('COLABORADOR/REPOSICAO'), valor = um('VALOR'), status = um('STATUS'), tipo = um('TIPO'), loja = um('LOJA'),
    entrada = um('ENTRADA'), motivo = um('MOTIVO'), faltante = um('FALTANTE'), obs = um('OBSERVACAO');
  const comeca = (p) => cab.findIndex((t) => semAcento(t).startsWith(p)); // TEMPO INICIO / TEMPO FINAL: carimbo do tempo em aberto (só leitura)
  const tIni = comeca('TEMPO INIC'), tFim = comeca('TEMPO FIN');
  // a SAIDA do turno é a que vem DEPOIS de ENTRADA (a anterior é a saída real do titular)
  const saida = (idx.SAIDA || []).find((i) => i > entrada) ?? -1;
  const quer = [colab, valor, status, tipo, loja, entrada, saida, motivo, faltante, obs, tIni, tFim].filter((i) => i >= 0).sort((a, b) => a - b);
  if (loja < 0 || !quer.length) return [];
  // uma leitura por faixa contínua de colunas necessárias (pula Valor e Chave Pix)
  const faixas = []; for (const i of quer) { const f = faixas.at(-1); if (f && i === f[1] + 1) f[1] = i; else faixas.push([i, i]); }
  const dados = {};
  for (const [a, b] of faixas) {
    const v = await ler(aba, `${letra(a)}2:${letra(b)}${ate}`);
    v.forEach((linha, r) => linha.forEach((x, j) => { (dados[r] ||= {})[a + j] = x; }));
  }
  const linhas = [];
  for (let r = 0; r < ate - 1; r++) {
    const d = dados[r]; if (!d || !txt(d[loja])) continue;
    const g = (i) => (i >= 0 ? d[i] : '');
    const vl = g(valor);
    linhas.push({ colab: txt(g(colab)), status: txt(g(status)), valor: typeof vl === 'number' ? vl : null, tipo: txt(g(tipo)), loja: txt(g(loja)),
      entrada: hhmm(g(entrada)), saida: hhmm(g(saida)), motivo: txt(g(motivo)), faltante: txt(g(faltante)), obs: txt(g(obs)),
      inicio: typeof g(tIni) === 'number' ? g(tIni) : null, fim: typeof g(tFim) === 'number' ? g(tFim) : null });
  }
  return linhas;
}

// Aba de domingo: lista à parte de quem trabalha só aos domingos. As colunas são achadas pelo CABEÇALHO (LOJA, HORÁRIO, FREQUÊNCIA/DIA,
// REPOSIÇÃO = colaborador, VALOR, "PIX" = na verdade o TIPO, OBSERVAÇÃO). NUNCA lê a coluna "CHAVE PIX". Devolve no formato de lerDia.
export async function lerDomingo(ler, aba, ate = 300) {
  let cab;
  try { cab = (await ler(aba, 'A1:H1'))[0].map(semAcento); } catch { return null; }
  const col = (...n) => cab.findIndex((t) => n.includes(t));
  const iLoja = col('LOJA', 'LOJAS'), iHor = col('HORARIO'), iFreq = col('FREQUENCIA', 'DIA'), iNome = col('REPOSICAO'), iValor = col('VALOR'), iTipo = col('PIX'), iObs = col('OBSERVACAO');
  if (iLoja < 0 || iHor < 0 || iNome < 0) return null;
  const ler1 = async (i) => (i < 0 ? [] : (await ler(aba, `${letra(i)}2:${letra(i)}${ate}`)).map((l) => l[0]));
  const [lojas, hors, freqs, nomes, valores, tiposCol, obss] = await Promise.all([iLoja, iHor, iFreq, iNome, iValor, iTipo, iObs].map(ler1));
  const tipos = new Set(['CLT', 'MEI', 'PRESTADOR', 'ELITE', 'BASE']);
  const linhas = [];
  lojas.forEach((bruta, i) => {
    const loja = txt(bruta).toUpperCase(); if (!loja) return;
    const m = /(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:as|às|a|-)\s*(\d{1,2}):(\d{2})/i.exec(txt(hors[i]));
    const tipo = txt(tiposCol[i]).toUpperCase(), obs = txt(obss[i]);
    linhas.push({ colab: txt(nomes[i]), status: '', valor: typeof valores[i] === 'number' ? valores[i] : null, tipo: tipos.has(tipo) ? tipo : '', loja,
      entrada: m ? `${m[1].padStart(2, '0')}:${m[2]}` : '', saida: m ? `${m[3].padStart(2, '0')}:${m[4]}` : '', motivo: 'ESPORADICO FIXO',
      faltante: '', obs: `DOMINGO (${txt(freqs[i]) || 'frequência não informada'})${obs ? ' · ' + obs : ''}`, inicio: null, fim: null });
  });
  return linhas;
}
const ehDomingo = (iso) => !!iso && new Date(iso + 'T12:00:00Z').getUTCDay() === 0;
// Dia completo: aba do dia + (aos domingos, quando existir) a aba "DOMINGO dd-mm-aaaa" juntada ao final
export async function lerDiaCompleto(ler, nome, abas) {
  const l = await lerDia(ler, nome);
  if (!l || !abas || !ehDomingo(dataDaAba(nome))) return l;
  // aceita "DOMINGO dd-mm-aaaa", "dd-mm-aaaa DOMINGO", com traço ou espaços
  const chave = nome.replace(/-/g, '');
  const d = abas.find((x) => { const n = x.toUpperCase().replace(/[\s-]/g, ''); return n === `DOMINGO${chave}` || n === `${chave}DOMINGO`; });
  if (!d) return l;
  const dom = await lerDomingo(ler, d);
  return dom?.length ? [...l, ...dom] : l;
}

export async function montarQuadro(ler, hojeNome, amanhaNome, abas) {
  const q = {};
  const h = await lerDiaCompleto(ler, hojeNome, abas);
  if (h) q.hoje = { data: dataDaAba(hojeNome), linhas: h };
  const a = await lerDiaCompleto(ler, amanhaNome, abas);
  if (a) q.planejamento = { data: dataDaAba(amanhaNome), linhas: a };
  return q;
}

// Histórico dos últimos `dias` dias (só linhas com colaborador e loja), com cache por data:
// dias passados não mudam, então cada aba é lida uma vez só. cache = { 'AAAA-MM-DD': linhas }.
export async function montarHistorico(ler, nomesAbas, hojeIso, cache, dias = 60, limite = 12) {
  const alvo = nomesAbas.map((n) => [n, dataDaAba(n)]).filter(([, d]) => d && d < hojeIso).sort((a, b) => b[1].localeCompare(a[1])).slice(0, dias);
  let lidos = 0;
  for (const [nome, data] of alvo) {
    // cache velho (sem motivo/faltante, que a tela Ponto e Faltas precisa) é relido; `limite`: no máximo N abas por execução
    if ((cache[data] && cache[data].every((x) => 'faltante' in x)) || lidos >= limite) continue;
    const l = await lerDiaCompleto(ler, nome, nomesAbas); // domingos juntam a aba "DOMINGO dd-mm-aaaa"
    // linha com colaborador OU com faltante (vaga em aberto de quem faltou também é falta); sem valor/Pix
    cache[data] = (l || []).filter((x) => x.loja && (x.colab || x.faltante)).map(({ loja, colab, entrada, saida, status, motivo, faltante }) => ({ data, loja, colab, entrada, saida, status, motivo, faltante }));
    lidos++;
  }
  const manter = new Set(alvo.map(([, d]) => d));
  for (const k of Object.keys(cache)) if (!manter.has(k)) delete cache[k];
  return { linhas: Object.keys(cache).sort().flatMap((k) => cache[k]), dias: Object.keys(cache).length, pendentes: alvo.filter(([, d]) => !cache[d]).length };
}

// Dias ARQUIVADOS: a aba Historico do Nova Operação tem o status final (o banco pode ter ficado como estava antes das confirmações).
// Lê A (data), E:F (colaborador, status) e J:N (loja, entrada, saída, motivo, faltante). NUNCA lê a coluna I (Chave Pix).
export async function historicoArquivado(ler, desde, ate, bloco = 5000) {
  const porData = new Map();
  for (let de = 2; de < 200000; de += bloco) {
    const fim = de + bloco - 1;
    const [a, b, c] = await Promise.all([ler('Historico', `A${de}:A${fim}`), ler('Historico', `E${de}:F${fim}`), ler('Historico', `J${de}:N${fim}`)]);
    if (!a.some((l) => txt(l[0]))) break;
    a.forEach((l, i) => {
      if (typeof l[0] !== 'number') return;
      const data = new Date((Math.floor(l[0]) - 25569) * 86400000).toISOString().slice(0, 10);
      if (data < desde || data >= ate) return;
      const [colab, status] = b[i].map(txt), [loja, entrada, saida, motivo, faltante] = c[i];
      if (!txt(loja) || !(colab || txt(faltante))) return;
      if (!porData.has(data)) porData.set(data, []);
      porData.get(data).push({ data, loja: txt(loja), colab, entrada: hhmm(entrada), saida: hhmm(saida), status, motivo: txt(motivo), faltante: txt(faltante) });
    });
  }
  return porData;
}
