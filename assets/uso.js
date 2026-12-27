/* IDEPI — uso.js: quem entrou no painel e o que mais usa (23/12/2026)
   Pedido do Ruan, igual ao Painel de Obras. Um documento por pessoa por dia em
   uso_app/{email}_{AAAA-MM-DD}, só com CONTAGENS (páginas abertas e tipos de
   botão). Não guarda o que foi digitado nem qual instrumento foi aberto.
   Sem a regra publicada no Firebase a gravação é negada e este arquivo se cala. */
(function (global) {
  'use strict';
  var IDEPI = global.IDEPI;
  if (!IDEPI) return;
  var NOMES = { index: 'Painel Geral', vigencias: 'Vigências', instrumentos: 'Todos os Instrumentos',
    execucao: 'Execução Financeira', ingressos: 'Ingressos de Recurso', pcf: 'Prestação de Contas',
    pagamentos: 'Relação de Pagamentos', fiscalgov: 'FiscalGov', indice: 'Índice Geral', 'ind-AP01': 'AP-01', 'ind-EX01': 'EX-01', 'ind-EX02': 'EX-02', 'ind-EX03': 'EX-03', 'ind-EX04': 'EX-04', 'ind-EX05': 'EX-05', 'ind-EX06': 'EX-06', 'ind-EX07': 'EX-07', 'ind-PC01': 'PC-01', 'ind-PC02': 'PC-02', admin: 'Usuários e Acessos' };
  // vale o primeiro que casar
  var TOQUES = [
    ['a[href*="sei.pi.gov.br"]', 'abrir_sei', 'Abrir no SEI'],
    ['a[href*="transferegov"]', 'abrir_tgov', 'Abrir no Transferegov'],
    ['[onclick*="xportar"], [id*="btnExcel"], .btn-excel', 'excel', 'Baixar Excel'],
    ['[onclick*="ficha"], [data-ficha], [class*="ficha"]', 'ficha', 'Ficha do instrumento'],
    ['a[href*="execucao.html?num"]', 'abrir_exec', 'Abrir execução do instrumento'],
    ['.flt-pill, .flt-op, .chip, .col-filters select', 'filtro', 'Filtros'],
    ['[class*="sino"], #btnSino', 'sino', 'Sino de novidades'],
    ['.sobre-btn, [class*="sobre"]', 'sobre', 'O que é esta página']
  ];
  var pendente = {}, eu = null, desligado = false;

  function soma(grupo, chave) { var k = grupo + '.' + chave; pendente[k] = (pendente[k] || 0) + 1; }
  function dia(menos) {
    var d = new Date(Date.now() - (menos || 0) * 864e5);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function gravar() {
    var db = IDEPI.auth && IDEPI.auth.db;
    if (desligado || !eu || !db || !Object.keys(pendente).length) return Promise.resolve();
    var lote = pendente; pendente = {};
    var FV = global.firebase.firestore.FieldValue;
    var corpo = { email: eu.email, nome: eu.nome, dia: dia(), ultimo: FV.serverTimestamp() };
    Object.keys(lote).forEach(function (k) {
      var p = k.split('.'); corpo[p[0]] = corpo[p[0]] || {}; corpo[p[0]][p[1]] = FV.increment(lote[k]);
    });
    return db.collection('uso_app').doc(eu.email + '_' + corpo.dia).set(corpo, { merge: true })
      .catch(function (e) {
        if (e && e.code === 'permission-denied') { desligado = true; return; }
        Object.keys(lote).forEach(function (k) { pendente[k] = (pendente[k] || 0) + lote[k]; });
      });
  }

  document.addEventListener('idepi-auth', function (e) {
    var u = e.detail && e.detail.usuario;
    if (eu || !u || !u.email) return;
    var perfil = (IDEPI.auth && IDEPI.auth.perfil) || {};
    eu = { email: String(u.email).toLowerCase(), nome: perfil.nome || u.email.split('@')[0] };
    var pagina = (location.pathname.split('/').pop() || 'index').replace('.html', '') || 'index';
    soma('paginas', pagina);
    // página nova na mesma visita não é acesso novo
    try {
      if (!sessionStorage.getItem('idepi_uso')) { soma('geral', 'acessos'); sessionStorage.setItem('idepi_uso', '1'); }
    } catch (x) { soma('geral', 'acessos'); }
    setTimeout(gravar, 3000);
    setInterval(gravar, 60000);
    if (e.detail.admin) setTimeout(desenhar, 1500);
  });
  document.addEventListener('click', function (e) {
    if (!eu || !e.target.closest) return;
    for (var i = 0; i < TOQUES.length; i++) if (e.target.closest(TOQUES[i][0])) { soma('toques', TOQUES[i][1]); return; }
  }, true);
  document.addEventListener('change', function (e) {
    if (eu && /busca/i.test(e.target.id || '')) soma('toques', 'busca');
  }, true);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') gravar(); });

  /* Quadro da tela Usuários e Acessos */
  function barras(mapa, nomes) {
    var ks = Object.keys(mapa).sort(function (a, b) { return mapa[b] - mapa[a]; }).slice(0, 10);
    if (!ks.length) return '<p class="pend-data">Nada registrado ainda.</p>';
    return ks.map(function (k) {
      return '<div style="display:grid;grid-template-columns:minmax(130px,30%) 1fr 40px;gap:10px;align-items:center;margin:5px 0;font-size:13px">' +
        '<span>' + IDEPI.esc(nomes[k] || k) + '</span>' +
        '<span style="background:#e5eaf2;border-radius:4px;height:8px"><i style="display:block;height:8px;border-radius:4px;background:#1a3a6e;width:' +
        Math.max(3, Math.round(mapa[k] / mapa[ks[0]] * 100)) + '%"></i></span><strong>' + mapa[k] + '</strong></div>';
    }).join('');
  }
  function desenhar() {
    var alvo = document.getElementById('listaUso');
    if (!alvo) return;
    gravar().then(function () {
      return IDEPI.auth.db.collection('uso_app').where('dia', '>=', dia(29)).get();
    }).then(function (s) {
      var pessoas = {}, pags = {}, toques = {};
      s.docs.forEach(function (x) {
        var d = x.data(), p = pessoas[d.email] = pessoas[d.email] || { nome: d.nome, dias: 0, acessos: 0, dia: '' };
        p.dias++; p.acessos += (d.geral && d.geral.acessos) || 0;
        if (d.dia > p.dia) {
          p.dia = d.dia;
          p.ultimo = d.ultimo && d.ultimo.toDate ? d.ultimo.toDate().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : d.dia;
        }
        Object.keys(d.paginas || {}).forEach(function (k) { pags[k] = (pags[k] || 0) + d.paginas[k]; });
        Object.keys(d.toques || {}).forEach(function (k) { toques[k] = (toques[k] || 0) + d.toques[k]; });
      });
      var nt = { busca: 'Busca' }; TOQUES.forEach(function (t) { nt[t[1]] = t[2]; });
      var lista = Object.keys(pessoas).map(function (k) { return pessoas[k]; })
        .sort(function (a, b) { return b.dia.localeCompare(a.dia); });
      alvo.innerHTML = '<div style="padding:14px 18px">' + (lista.map(function (p) {
        return '<p style="margin:0 0 6px;font-size:13px"><strong>' + IDEPI.esc(p.nome) + '</strong>: último acesso ' +
          IDEPI.esc(p.ultimo) + ', ' + p.dias + (p.dias === 1 ? ' dia' : ' dias') + ', ' + p.acessos +
          (p.acessos === 1 ? ' acesso' : ' acessos') + '</p>';
      }).join('') || '<p class="pend-data">Ninguém registrado ainda.</p>') +
        '<h4 style="margin:14px 0 4px;font-size:13px">Páginas mais abertas</h4>' + barras(pags, NOMES) +
        '<h4 style="margin:14px 0 4px;font-size:13px">O que mais usam</h4>' + barras(toques, nt) + '</div>';
    }).catch(function (e) {
      alvo.innerHTML = '<p class="pend-data" style="padding:14px 18px">Não consegui ler o uso (' + IDEPI.esc(e.code || e.message) + ').</p>';
    });
  }
})(window);
