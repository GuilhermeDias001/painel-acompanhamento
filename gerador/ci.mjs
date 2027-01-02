// Roda no GitHub Actions (pasta gerador/ do repositório): abre o cofre, gera os dados
// e monta a pasta _site/ que o fluxo publica no Pages. Nunca imprime segredo: os logs
// de repositório público são públicos.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cifrar, decifrar } from './cofre.mjs';
import { gravarSupabase, semearQuadro, importarCadastro, importarAnalise, importarCorrecoes, importarContatos } from './supabase.mjs';
import { backupDiario } from './backup.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..');
const COFRE = join(RAIZ, 'segredos.enc');
const CHAVE = process.env.CHAVE_CI;
const s = decifrar(readFileSync(COFRE, 'utf8'), CHAVE);
// o Actions passa a esconder esses valores se algum dia aparecerem no log
for (const v of [s.token.refresh_token, s.token.access_token, s.senha]) if (v) console.log(`::add-mask::${v}`);

const TOKEN = join(process.env.RUNNER_TEMP || AQUI, 'ms.json');
writeFileSync(TOKEN, JSON.stringify(s.token));
writeFileSync(join(AQUI, 'senha.txt'), s.senha);
writeFileSync(join(AQUI, '.sal.json'), JSON.stringify(s.sal));
if (s.fixos) writeFileSync(join(AQUI, 'fixos.json'), JSON.stringify(s.fixos));
if (s.extras) writeFileSync(join(AQUI, 'lojas-extra.json'), JSON.stringify(s.extras));
if (s.farmoEnderecos) writeFileSync(join(AQUI, 'farmo-enderecos.json'), JSON.stringify(s.farmoEnderecos)); // endereços de pacientes (só no cofre)
if (s.contratosAjustes) writeFileSync(join(AQUI, 'contratos-ajustes.json'), JSON.stringify(s.contratosAjustes)); // titulares conforme a Escala das lojas
if (s.esporadicosAjustes) writeFileSync(join(AQUI, 'esporadicos-ajustes.json'), JSON.stringify(s.esporadicosAjustes)); // esporadicos conforme a Escala das lojas
if (s.farmoCoordenadas) writeFileSync(join(AQUI, 'farmo-coordenadas.json'), JSON.stringify(s.farmoCoordenadas)); // coordenadas conferidas à mão
// cache das coordenadas das lojas (mapa): cifrado no repositório, aberto só durante a execução
// caches cifrados no repositório, abertos só durante a execução: coordenadas das lojas e histórico do quadro
const CACHES = [['geocache.enc', 'geocache.json', 'coordenadas'], ['historico-quadro.enc', 'historico-quadro.json', 'histórico do quadro']]
  .map(([enc, json, nome]) => ({ enc: join(RAIZ, enc), json: join(AQUI, json), nome }));
for (const c of CACHES) { c.antes = existsSync(c.enc) ? JSON.stringify(decifrar(readFileSync(c.enc, 'utf8'), CHAVE)) : '{}'; writeFileSync(c.json, c.antes); }

try {
  execFileSync(process.execPath, [join(AQUI, 'atualizar-dados.mjs')], {
    cwd: AQUI, stdio: 'inherit', env: { ...process.env, TUF_TOKEN_FILE: TOKEN, TUF_NAO_PUBLICAR: '1' },
  });
} finally {
  // o token Microsoft se renova a cada uso: guarda o novo no cofre (o antigo segue válido até vencer)
  const novo = JSON.parse(readFileSync(TOKEN, 'utf8'));
  if (novo.refresh_token && novo.refresh_token !== s.token.refresh_token) {
    writeFileSync(COFRE, cifrar({ ...s, token: novo }, CHAVE));
    console.log('cofre: token renovado');
  }
}

for (const c of CACHES) {
  const depois = existsSync(c.json) ? readFileSync(c.json, 'utf8') : '{}';
  if (depois !== c.antes) { writeFileSync(c.enc, cifrar(JSON.parse(depois), CHAVE)); console.log(`cofre: ${c.nome} atualizado`); }
}

// Supabase (Fase 3): só grava se o segredo SUPABASE_SECRET existir; falha aqui não derruba o site
if (process.env.SUPABASE_SECRET) {
  try {
    console.log(await gravarSupabase(JSON.parse(readFileSync(join(AQUI, 'dados.json'), 'utf8')), process.env.SUPABASE_SECRET));
  } catch (e) { console.log('FALHA Supabase: ' + String(e.message).slice(0, 200)); }
  try {
    console.log(await semearQuadro(JSON.parse(readFileSync(join(AQUI, 'dados.json'), 'utf8')), process.env.SUPABASE_SECRET));
  } catch (e) { console.log('FALHA quadro no banco: ' + String(e.message).slice(0, 200)); }
  // foto do cadastro único e da fila no banco, CIFRADA, para a conferência feita no PC (sem dado pessoal: CPF/e-mail/telefones ficam de fora)
  try {
    const hh = { apikey: process.env.SUPABASE_SECRET }; if (process.env.SUPABASE_SECRET.startsWith('eyJ')) hh.Authorization = 'Bearer ' + process.env.SUPABASE_SECRET;
    const todas = async (tab, cols) => { const t = []; for (let o = 0; ; o += 1000) { const r = await fetch(`https://jetujppwmyzyfkaflplj.supabase.co/rest/v1/${tab}?select=${cols}&order=${tab === 'cadastro_pessoa' ? 'chave' : 'criado_em'}&limit=1000&offset=${o}`, { headers: hh }); if (!r.ok) throw new Error(tab + ' HTTP ' + r.status); const l = await r.json(); t.push(...l); if (l.length < 1000) break; } return t; };
    // cota do Supabase (02/01/2027): só 1 releitura do cadastro por dia; a marca fica em painel.area='snapshot_cadastro'
    const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), url = 'https://jetujppwmyzyfkaflplj.supabase.co/rest/v1/painel';
    const marca = await (await fetch(url + '?select=versao&area=eq.snapshot_cadastro', { headers: hh })).json();
    if (marca[0]?.versao !== hoje) {
    const snap = { geradoEm: new Date().toISOString(), pessoas: await todas('cadastro_pessoa', 'chave,cod,nome,dados,origem,criado_em,atualizado_em'), pendentes: await todas('cadastro_pendente', 'id,origem,nome,duvida,proposta,candidatos,status,decisao,criado_em,decidido_em') };
    const f = join(RAIZ, 'snapshot-cadastro.enc'); const novo = JSON.stringify({ ...snap, geradoEm: undefined });
    let igual = false; try { igual = JSON.stringify({ ...decifrar(readFileSync(f, 'utf8'), CHAVE), geradoEm: undefined }) === novo; } catch { /* primeira vez */ }
    if (!igual) { writeFileSync(f, cifrar(snap, CHAVE)); console.log(`snapshot do cadastro: ${snap.pessoas.length} pessoas, ${snap.pendentes.length} pendentes`); }
    await fetch(url + '?on_conflict=area', { method: 'POST', headers: { ...hh, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ area: 'snapshot_cadastro', dados: {}, versao: hoje, atualizado_em: new Date().toISOString() }]) });
    }
  } catch (e) { console.log('FALHA snapshot cadastro: ' + String(e.message).slice(0, 160)); }
  if (s.cadastroImport) {
    try {
      const msg = await importarCadastro(s.cadastroImport, process.env.SUPABASE_SECRET);
      console.log(msg);
      // feito: tira a lista (1 MB) do cofre para ele não crescer a cada renovação do token
      const atual = decifrar(readFileSync(COFRE, 'utf8'), CHAVE); delete atual.cadastroImport;
      writeFileSync(COFRE, cifrar(atual, CHAVE)); console.log('cofre: lista do cadastro único removida');
    }
    catch (e) { console.log('FALHA importação do cadastro: ' + String(e.message).slice(0, 200)); }
  }
  if (s.contatosImport) {
    try {
      console.log(await importarContatos(s.contatosImport, process.env.SUPABASE_SECRET));
      const atual = decifrar(readFileSync(COFRE, 'utf8'), CHAVE); delete atual.contatosImport;
      writeFileSync(COFRE, cifrar(atual, CHAVE)); console.log('cofre: pacote de contatos removido');
    } catch (e) { console.log('FALHA contatos: ' + String(e.message).slice(0, 220)); }
  }
  if (s.correcoesImport) {
    try {
      console.log(await importarCorrecoes(s.correcoesImport, process.env.SUPABASE_SECRET));
      const atual = decifrar(readFileSync(COFRE, 'utf8'), CHAVE); delete atual.correcoesImport;
      writeFileSync(COFRE, cifrar(atual, CHAVE)); console.log('cofre: pacote de correções removido');
    } catch (e) { console.log('FALHA correções do cadastro: ' + String(e.message).slice(0, 220)); }
  }
  if (s.analiseImport) {
    try {
      console.log(await importarAnalise(s.analiseImport, process.env.SUPABASE_SECRET));
      const atual = decifrar(readFileSync(COFRE, 'utf8'), CHAVE); delete atual.analiseImport;
      writeFileSync(COFRE, cifrar(atual, CHAVE)); console.log('cofre: fila de análise removida');
    } catch (e) { console.log('FALHA fila de análise: ' + String(e.message).slice(0, 220)); }
  }
  // resultado do backup fica no banco (painel.area='backup_status'): o site pode mostrar "último backup" e alertar se parar
  const statusBackup = async (corpo) => {
    const k = process.env.SUPABASE_SECRET, hd = { apikey: k, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' };
    if (k.startsWith('eyJ')) hd.Authorization = 'Bearer ' + k;
    await fetch('https://jetujppwmyzyfkaflplj.supabase.co/rest/v1/painel?on_conflict=area', { method: 'POST', headers: hd, body: JSON.stringify([{ area: 'backup_status', dados: corpo, versao: String(Date.now()), atualizado_em: new Date().toISOString() }]) }).catch(() => {});
  };
  try {
    const msg = await backupDiario(process.env.SUPABASE_SECRET, JSON.parse(readFileSync(TOKEN, 'utf8')).access_token, CHAVE);
    console.log(msg);
    if (!msg.includes('já existe')) await statusBackup({ ok: true, em: new Date().toISOString(), resumo: msg });
  } catch (e) {
    console.log('FALHA backup: ' + String(e.message).slice(0, 200));
    await statusBackup({ ok: false, em: new Date().toISOString(), erro: String(e.message).slice(0, 200) });
  }
}
// Site antigo (GitHub Pages) DESATIVADO (auditoria 11/10, M4/F-07): não publica mais o painel nem o dados.enc.json;
// só uma página que leva ao endereço novo (Cloudflare). O 404.html faz o mesmo para qualquer caminho antigo.
const SITE = join(RAIZ, '_site');
mkdirSync(SITE, { recursive: true });
const NOVO = 'https://painel-site.pages.dev/';
const redirecionar = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${NOVO}"><title>Painel de Controle mudou de endereço</title></head>
<body style="font:16px system-ui,sans-serif;margin:40px"><p>O Painel de Controle mudou de endereço: <a href="${NOVO}">${NOVO}</a></p>
<script>location.replace('${NOVO}'+location.hash)</script></body></html>`;
writeFileSync(join(SITE, 'index.html'), redirecionar);
writeFileSync(join(SITE, '404.html'), redirecionar);
console.log('site antigo: só redirecionamento em _site/');
