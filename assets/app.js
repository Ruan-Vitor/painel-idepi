/* ══════════════════════════════════════════════════════════════════════════
   IDEPI — app.js
   Funções compartilhadas por todos os painéis.

   MOTIVO DE EXISTIR: até 26/07/2026 cada HTML tinha a sua própria cópia de
   parseDate/calcStatus/temFoto/isFinalizado. As cópias tinham divergido —
   o fiscalgov.html, por exemplo, ignorava a vigência suspensiva e mostrava
   um status diferente do vigencias.html para o MESMO convênio.
   Agora existe uma única implementação: esta.

   Expõe tudo em window.IDEPI (namespace global, sem módulos, para funcionar
   com os onclick="..." inline que as páginas já usam).
   ══════════════════════════════════════════════════════════════════════════ */
(function (global) {
  'use strict';

  var IDEPI = global.IDEPI || (global.IDEPI = {});

  /* ── DATAS ─────────────────────────────────────────────────────────────── */

  /** Converte "DD/MM/AAAA" ou "AAAA-MM-DD" em Date (meia-noite local). */
  function parseDateBR(s) {
    if (!s) return null;
    s = String(s).trim();
    var m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    return null;
  }

  /** Hoje à meia-noite — recalculado a cada chamada (a aba pode ficar aberta
      virando o dia; usar uma constante daria contagem errada). */
  function hoje() {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function diasAte(data) {
    if (!data) return null;
    return Math.round((data - hoje()) / 86400000);
  }

  /* ── TEXTO ─────────────────────────────────────────────────────────────── */

  /** Remove acentos e baixa a caixa — para comparar situações vindas da API. */
  function norm(s) {
    return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  /** Escapa HTML. Use SEMPRE que jogar dado da API dentro de innerHTML. */
  function esc(s) {
    return (s === null || s === undefined ? '' : String(s))
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ── NÚMEROS / MOEDA ───────────────────────────────────────────────────── */

  /** "1.234.567,89" → 1234567.89 · devolve 0 quando não dá para converter. */
  function parseReais(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    if (!v) return 0;
    var n = parseFloat(
      String(v).replace(/R\$/g, '').replace(/\s| /g, '')
               .replace(/\./g, '').replace(',', '.')
    );
    return isNaN(n) ? 0 : n;
  }

  function fmtNum(n) {
    return (n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtReais(n) {
    return 'R$ ' + fmtNum(parseReais(n));
  }

  /** Resumo curto para header: 12.345.678 → "R$ 12,3M". */
  function fmtCompacto(n) {
    n = parseReais(n);
    if (!n) return '—';
    if (n >= 1e9) return 'R$ ' + (n / 1e9).toFixed(1).replace('.', ',') + 'B';
    if (n >= 1e6) return 'R$ ' + (n / 1e6).toFixed(1).replace('.', ',') + 'M';
    if (n >= 1e3) return 'R$ ' + (n / 1e3).toFixed(0) + 'k';
    return fmtReais(n);
  }

  function diasAtras(ts) {
    var d = Math.floor((Date.now() - ts) / 86400000);
    if (d <= 0) return 'hoje';
    if (d === 1) return 'ontem';
    return 'há ' + d + ' dias';
  }

  /* ══════════════════════════════════════════════════════════════════════
     REGRAS DE NEGÓCIO — fonte única da verdade
     ══════════════════════════════════════════════════════════════════════ */

  /* Situações que significam "acabou". Verificamos os três campos porque a
     API da CGU tem bug conhecido (chamado #48358198): devolve "NORMAL" para
     instrumentos que o Transferegov já mostra como encerrados. Por isso
     situacao_tgov e sit_contrat_tgov têm prioridade sobre situacao.

     Qualquer estado de prestação de contas encerra o acompanhamento — abrir
     a PCF, mesmo por antecipação, é dizer que a obra acabou. A ÚNICA exceção
     é "Aguardando Prestação de Contas", tratada logo abaixo: ali a PCF ainda
     não foi aberta. Por isso REGEX_AGUARDA_PC é consultada ANTES desta. */
  var REGEX_FIN = /prestacao\s*de\s*contas|tomada\s*de\s*contas|finalizad|concluid|encerrad|rescindid|anulad|inadimplent/;

  /* O Transferegov nunca escreve "vencido": um instrumento cuja vigência
     acabou sem prestação de contas entregue aparece assim. É o vencido mais
     grave que existe. */
  var REGEX_AGUARDA_PC = /aguardando\s*prestacao\s*de\s*contas/;

  /* Ruído conhecido das colunas T/U — valor do filtro da tela que vazou. */
  var SIT_IGNORADA = { '': 1, '—': 1, '-': 1, 'erro': 1, 'todas': 1, 'n/a': 1, 'n/d': 1 };

  /* Vigência acabou, mas a prestação de contas JÁ ANDA.
     Pedido do Ruan em 04/09/2026 olhando o 648107, que a planilha de PCFs do
     setor marca como `em_analise` e a CGU dá como ADIMPLENTE — só o painel
     insistia em VENCIDO, porque olhava a data (12/05/2019) e mais nada.

     Três etapas encerram: em análise, concluída e aprovada. A primeira versão
     olhava só `em_analise` e deixou o 899530 (PCF CONCLUÍDA, mais adiantada
     que "em análise") aparecendo como VENCIDO — de novo foi o Ruan quem viu.
     PCF NÃO INICIADA com vigência vencida continua VENCIDA, e das graves:
     ali a prestação sequer começou.

     `pcf_etapa` vem do main.py, do `_estado_pcf.json`, que traz as 28 linhas
     da planilha do setor. Ela às vezes está na FRENTE da coluna T lida do
     Transferegov — no 899530 a planilha dizia Concluída e a coluna T ainda
     dizia "Em execução". */
  var ETAPAS_PCF_ENCERRA = { 'em_analise': 1, 'concluida': 1, 'aprovada': 1 };

  function pcfEncerra(c) {
    return !!(c && ETAPAS_PCF_ENCERRA[String(c.pcf_etapa || '').trim()]);
  }

  /** Primeiro campo que disser algo decisivo é o que vale.
   *  @returns {'fim'|'aguarda'|'aguarda_cgu'|null}
   *  'aguarda_cgu' distingue o sinal que veio da CGU — ver calcStatus(). */
  function leSituacao(c) {
    if (!c) return null;
    var campos = [c.situacao_tgov, c.sit_contrat_tgov, c.situacao];
    for (var i = 0; i < campos.length; i++) {
      var s = norm(campos[i]).trim();
      if (SIT_IGNORADA[s]) continue;
      if (REGEX_AGUARDA_PC.test(s)) return i === 2 ? 'aguarda_cgu' : 'aguarda';
      if (REGEX_FIN.test(s)) return 'fim';
    }
    return null;
  }

  function isFinalizado(c) {
    return leSituacao(c) === 'fim';
  }

  /** Vigência encerrada com a prestação de contas ainda por entregar. */
  function aguardaPrestacao(c) {
    var s = leSituacao(c);
    return s === 'aguarda' || s === 'aguarda_cgu';
  }

  /**
   * Status de vigência de um convênio.
   * Considera a cláusula suspensiva quando ela é anterior (ou igual) à
   * vigência normal — é ela que passa a valer como prazo efetivo.
   *
   * @returns {{st:string, dias:number|null, temSusp:boolean}}
   *   st ∈ normal | alerta | atencao | critico | vencido | finalizado
   */
  function calcStatus(c) {
    var sit = leSituacao(c);
    if (sit === 'fim') return { st: 'finalizado', dias: null, temSusp: false };

    /* A vigência da Emendas Senador entra como RESERVA, nunca por cima da
       CGU. Proposta ainda não celebrada não existe para a CGU, então o
       main.py grava vazio — mas o setor já definiu o prazo (os cinco
       pré-instrumentos terminam em 31/12/2029). Sem isso eles apareciam como
       "sem data" tendo prazo, SEI e fiscal (04/08/2026). */
    var dVig = parseDateBR(c.vigencia_fmt || c.vigencia) ||
               parseDateBR(c.vigencia_emendas);
    var dSus = parseDateBR(c.vigencia_suspensiva);

    var temSusp = false;
    var dataEf = dVig;
    if (dSus && (!dVig || dSus <= dVig)) { dataEf = dSus; temSusp = true; }

    var dias = dataEf ? diasAte(dataEf) : null;

    /* Aguardando PCF é vencido mesmo sem data utilizável: a própria situação
       do Transferegov já diz que a vigência acabou.

       SALVO quando o sinal veio da CGU e a data diz o contrário (18/08/2026).
       O texto da CGU é derivado do término que ELA conhece, e desde 13/08 a
       vigência vem do Transferegov, que enxerga aditivo semanas antes. O
       899533 tinha 07/07/2027 pelo Tgov — 323 dias pela frente —, contratação
       "Normal" e situação "Em execução", e aparecia VENCIDO porque a CGU ainda
       estava em 07/07/2026. Vigência que não acabou não pode estar aguardando
       prestação de contas: é contradição, e vale a fonte mais nova, que é a
       data. Dito pelo TRANSFEREGOV, nada muda — ele continua decidindo. */
    /* PCF em análise vence os dois caminhos de "vencido" abaixo — o da
       situação e o da data. Fica ANTES deles porque a pergunta "a prestação
       de contas já está correndo?" é mais nova e mais específica do que
       "a data passou?".

       Cai em FINALIZADO, e não num status próprio: decisão do Ruan em
       04/09/2026, depois de ver o card separado no ar. É o mais coerente
       com o resto — REGEX_FIN já trata "prestação de contas" como fim de
       acompanhamento, e um card à parte duplicava o conceito. */
    if (pcfEncerra(c) &&
        (sit === 'aguarda' || sit === 'aguarda_cgu' || (dias !== null && dias < 0)))
      return { st: 'finalizado', dias: null, temSusp: false };

    if (sit === 'aguarda') return { st: 'vencido', dias: dias, temSusp: temSusp };
    /* Condição ESTREITA: exige que a data tenha vindo do TRANSFEREGOV. Com
       dados só da CGU, data futura convivendo com "aguardando PCF" é
       contradição INTERNA dela, e ali vale a decisão de 03/08/2026 — acredita-se
       na situação, porque o dataFinalVigencia da CGU tem defeito conhecido. */
    if (sit === 'aguarda_cgu' &&
        !(c.vigencia_origem === 'Transferegov' && dias !== null && dias >= 0))
      return { st: 'vencido', dias: dias, temSusp: temSusp };

    /* Sem data e sem situação decisiva NÃO é finalizado — é dado que falta.
       São as propostas ainda não assinadas (999001, 999050, 999010, 999021),
       que não têm início nem término de vigência em fonte nenhuma. Devolver
       'finalizado' aqui inflava o card de encerrados e, pior, fazia o KPI de
       eficiência mostrar 100% de conclusão para quem sequer começou.
       O main.py sempre chamou isso de SEM DATA — os dois agora concordam. */
    if (dias === null) return { st: 'sem_data', dias: null, temSusp: false };

    var st = dias < 0 ? 'vencido'
           : dias <= 30 ? 'critico'
           : dias <= 60 ? 'atencao'
           : dias <= 90 ? 'alerta'
           : 'normal';
    return { st: st, dias: dias, temSusp: temSusp };
  }

  /* ── Fase pela planilha Emendas Senador (coluna V) ────────────────────────
     O setor pinta a linha da Emendas para marcar em que pé está a obra. A cor
     vira texto na coluna V e chega aqui como `fase_emendas`.

     É PROPOSITALMENTE independente do Transferegov: a Emendas reflete o
     acompanhamento interno, que anda em ritmo próprio. Onde as duas
     divergirem, é informação, não erro.

     A cor NUNCA é o único sinal: cada fase tem também rótulo e sigla. Tela de
     toque não tem hover (lição de 27/07/2026), e verde/vermelho é o par que
     mais exclui quem não distingue cor. */
  var FASES = {
    recurso: { rotulo: 'Recurso recebido', sigla: 'R', cor: '#16a34a',
               desc: 'Já entrou repasse federal na conta do instrumento' },
    projeto: { rotulo: 'Projeto aprovado', sigla: 'P', cor: '#eab308',
               desc: 'Contratado e sem cláusula suspensiva — o projeto passou, ' +
                     'mas ainda não entrou recurso' },
    suspensiva: { rotulo: 'Em cláusula suspensiva', sigla: 'S', cor: '#f97316',
               desc: 'Contratado, mas travado por cláusula suspensiva e ainda ' +
                     'sem recurso' },
    proposta: { rotulo: 'Proposta não assinada', sigla: 'N', cor: '#a78bfa',
               desc: 'Ainda não virou instrumento: não há prazo correndo' },
    arquivado: { rotulo: 'Arquivado', sigla: 'X', cor: '#ef4444',
               desc: 'Não segue adiante (linha vermelha na Emendas Senador)' }
  };

  var ORDEM_FASE = ['proposta', 'suspensiva', 'projeto', 'recurso'];

  /** Fase DERIVADA do que o próprio painel já sabe.
   *
   *  Antes vinha da cor que o setor pinta na Emendas (coluna V). Trocamos em
   *  04/08/2026 por dois motivos: a aba de 2022 não usa o amarelo, então os
   *  40 do legado ficavam todos como "em andamento" mesmo tendo projeto
   *  aprovado; e o que de fato comprova a aprovação do projeto é a SAÍDA da
   *  cláusula suspensiva, que o sistema já lê do Transferegov.
   *
   *  ⚠️  Não é uma escada rígida. Recurso pode entrar ANTES de a suspensiva
   *  sair — acontece hoje no 992850 (Belém) e no 992940 (Curral Novo). Por
   *  isso o dinheiro é verificado primeiro: é o fato mais forte, e quem quer
   *  saber da cláusula tem a tag e o card próprios no Painel Geral.
   *
   *  @returns {{chave,sigla,cor,desc,rotulo}|null} */
  function faseDe(c) {
    if (!c) return null;
    var chave;

    if (norm(c.fase_emendas).indexOf('arquivad') !== -1) {
      chave = 'arquivado';
    } else if (!parseDateBR(c.vigencia_inicio)) {
      chave = 'proposta';                       // sem início: nem assinado
    } else if (liberadoDe(c) > 0) {
      chave = 'recurso';                        // dinheiro em conta vence tudo
    } else if (REGEX_SUSPENSIVA.test(norm(c.sit_contrat_tgov))) {
      chave = 'suspensiva';
    } else {
      chave = 'projeto';
    }

    var f = FASES[chave];
    return { chave: chave, sigla: f.sigla, cor: f.cor,
             desc: f.desc, rotulo: f.rotulo };
  }

  /** Faixa lateral fina + rótulo acessível. Fundo pintado brigaria com o
   *  texto e com as cores de status que os cards já usam. */
  function faixaFase(c) {
    var f = faseDe(c);
    if (!f) return '';
    return '<span class="fase-faixa fase-' + f.chave + '" title="' +
           esc(f.rotulo + ' — ' + f.desc) + '" aria-label="' + esc(f.rotulo) +
           '"><span class="sr-only">' + esc(f.rotulo) + '</span></span>';
  }

  /** Município entre parênteses, quando o objeto não o nomeia.
   *
   *  Parte dos objetos da CGU não diz a cidade — o 988901 é só "PAVIMENTAÇÃO
   *  DE ESTRADAS VICINAIS" e fica em Paulistana. O nome vem do controle do
   *  setor (planilha Emendas), NÃO da CGU nem do Transferegov: por isso sai
   *  entre parênteses e em estilo próprio, separado do objeto, em vez de ser
   *  emendado ao texto como se fosse oficial.
   *
   *  Se o objeto já cita a cidade, não repete. */
  function municipioExtra(c) {
    var m = String((c && c.municipio_emendas) || '').trim();
    if (!m) return '';

    /* Obra multimunicípio traz a lista inteira: o 894024 tem 24 cidades e,
       inteiro, arrebentava a largura da coluna (04/08/2026). Mostra as duas
       primeiras e conta o resto; a lista completa fica no balão. */
    var partes = m.split(/\s*,\s*/).filter(Boolean);
    var curto = m;
    if (partes.length > 2) {
      curto = partes.slice(0, 2).join(', ') + ' +' + (partes.length - 2);
    }

    /* Se o objeto já cita a (primeira) cidade, não repete. */
    var obj = norm(c.objeto);
    var alvo = norm(partes[0] || '')
      .replace(/[-–/]\s*pi\.?$/, '').trim();
    if (alvo && partes.length === 1 && obj.indexOf(alvo) !== -1) return '';

    var titulo = (partes.length > 2 ? partes.length + ' municípios: ' + m : m) +
      ' — conforme o controle do setor (planilha Emendas Senador); não consta ' +
      'do objeto oficial';
    return ' <span class="muni-extra" title="' + esc(titulo) + '">(' +
           esc(curto) + ')</span>';
  }

  /** Legenda — obrigatória, porque no celular o balão de hover não existe.
   *  Segue ORDEM_FASE (do mais atrasado ao mais adiantado); "arquivado" fica
   *  de fora porque instrumento arquivado nem entra na coluna A. */
  function legendaFases() {
    return ORDEM_FASE.map(function (k) {
      var f = FASES[k];
      return '<span class="fase-leg" title="' + esc(f.desc) + '">' +
             '<i class="fase-faixa fase-' + k + '"></i>' + esc(f.rotulo) + '</span>';
    }).join('');
  }

  /* ── PAC e concedente ─────────────────────────────────────────────────
   *
   *  PAC é DERIVADO do tipo de instrumento: Termo de Compromisso é a forma
   *  que o Novo PAC usa, direto com o ministério, sem mandatária. Regra dita
   *  pelo setor em 06/08/2026 e conferida contra as abas "NOVO PAC SELEÇÕES"
   *  e "NOVO PAC PRIORIDADES" da Emendas Senador: dos que viraram
   *  instrumento, 967173, 967182 e 965789 estão nas abas e os três são Termo
   *  de Compromisso. As linhas de Atalaia, Tinguis e Nova Algodões NÃO
   *  contam — são pedido ao ministério ("Aguardar Ministerio abrir Programa
   *  pra gente conseguir cadastrar propostas"), sem número e sem programa.
   *
   *  Não existe campo de PAC em fonte nenhuma: o que parecia citar PAC nos
   *  dados era "PACHECO" e "PAC ENGENHARIA LTDA", nomes de empresa.
   *
   *  Hoje são 5: 967173, 967182, 992850, 992940 (MCID) e 965789 (MIDR). */
  function isPAC(c) {
    return /termo\s+de\s+compromisso/.test(norm(c && c.tipo_instrumento));
  }

  /** Órgão concedente — o ministério de quem é o convênio.
   *
   *  ⚠️  Vem do documento de VIGÊNCIAS. O registro da execução tem um campo
   *  de mesmo nome que guarda coisa diferente: a MANDATÁRIA, e sempre
   *  "Caixa Economica Federal (inferido)". Em contrato de repasse a Caixa
   *  opera, mas o concedente continua sendo o ministério — os dois aparecem,
   *  em chips separados. */
  function concedenteDe(c) {
    if (!c) return { sigla: '', nome: '' };
    var sigla = String(c.concedente_sigla || '').trim();
    var nome  = String(c.concedente || '').trim();
    /* Só o do exec ("Caixa ... (inferido)") não serve de concedente. */
    if (!sigla && /inferido/i.test(nome)) nome = '';
    return { sigla: sigla, nome: nome };
  }

  /** Órgão executor: quem opera o instrumento (FUNASA, CODEVASF, CAIXA, ou
   *  o ministério quando o convênio é direto). FONTE ÚNICA para filtro e tela.
   *
   *  A regra em cascata mora no Python (normalizar.orgao_executor) e chega
   *  pronta no campo `orgao_executor`. Aqui só se lê, e de propósito: a regra
   *  precisa do arquivo de correção manual e da mandatária do exec, que o
   *  navegador não tem. Copiar a cascata para cá seria ter duas regras.
   *
   *  NÃO use `orgao_vinculado` nem `mandataria` para contar órgão: em
   *  30/09/2026 o campo dava 16 da FUNASA e eram 18. */
  var ORIGEM_ORGAO = {
    manual: 'correção manual',
    orgao_vinculado: 'órgão vinculado, Transferegov',
    orgao_vinculado_cgu: 'órgão vinculado, CGU',
    mandataria: 'mandatária',
    mandataria_exec: 'mandatária (execução)',
    emendas: 'mandatária na Emendas Senador',
    concedente: 'convênio direto com o ministério'
  };
  function orgaoExecutorDe(c) {
    var sigla = String(c && c.orgao_executor || '').trim();
    var origem = String(c && c.orgao_executor_origem || '').trim();
    return {
      sigla: sigla,
      rotulo: sigla || 'Sem classificação',
      origem: origem,
      origemTexto: ORIGEM_ORGAO[origem] || origem
    };
  }

  /* ══════════════════════════════════════════════════════════════════════
     QUANTO JÁ ENTROU — fonte única

     REGRA DO PROJETO: o TRANSFEREGOV é a fonte de verdade; a CGU é a cômoda.
     A CGU atrasa semanas e às vezes não publica (em 04/08/2026 dava R$ 2,375
     mi ao 969555 contra R$ 2,625 mi reais). Vale para TUDO que envolva
     dinheiro recebido, não só para um card.

     Ordem de preferência:
       1. ingressos tipo "F" do `historico_repasses` — vêm do Transferegov e
          a varredura das 08:30 atualiza todo dia útil;
       2. `v_liberado` da CGU — só quando não há histórico do convênio.

     O histórico é guardado aqui uma vez (IDEPI.usarHistorico) para que
     nenhuma tela precise passá-lo em cada chamada — passar à mão foi como o
     mesmo convênio já apareceu com dois números em telas diferentes.
     ══════════════════════════════════════════════════════════════════════ */

  var _historico = {};

  /** Chame uma vez, ao carregar os dados. */
  function usarHistorico(h) { _historico = h || {}; }

  /** Soma dos ingressos de um tipo ('F' federal, 'C' contrapartida). */
  function somaIngressos(numero, tipo) {
    var h = _historico[numero];
    if (!h || !Array.isArray(h.ingressos) || !h.ingressos.length) return null;
    var t = String(tipo).toUpperCase(), s = 0;
    h.ingressos.forEach(function (i) {
      if (String(i && i.tipo || '').toUpperCase() === t) s += parseReais(i.valor);
    });
    return s;
  }

  /* Busca pela CONTA BANCÁRIA (09/10/2026). A conta só existe no histórico de
     ingressos (93 dos 108) e é guardada sem o traço do dígito ("83518" para a
     8351-8 do BB), enquanto a agência vem com traço ("3791-5"). Por isso os
     dois lados perdem ponto, traço, barra e espaço antes de comparar:
     "8351-8", "83518" e "8.351-8" acham o mesmo convênio. Mínimo de 3
     caracteres, senão "1" casaria com quase toda conta. */
  function _semSeparador(v) { return String(v || '').toLowerCase().replace(/[.\-\/\s]/g, ''); }

  /** {banco, agencia, conta} do convênio, ou null sem histórico. */
  function contaDe(numero) {
    var h = _historico[numero];
    if (!h || !(h.conta || h.agencia)) return null;
    return { banco: h.banco || '', agencia: h.agencia || '', conta: h.conta || '' };
  }

  /** O texto buscado casa com a conta ou a agência do convênio? */
  function casaConta(numero, q) {
    var b = _semSeparador(q), c = contaDe(numero);
    if (b.length < 3 || !c) return false;
    return _semSeparador(c.conta).indexOf(b) !== -1 || _semSeparador(c.agencia).indexOf(b) !== -1;
  }

  /** Repasse FEDERAL já recebido. Transferegov primeiro, CGU como reserva. */
  function liberadoDe(c) {
    if (!c) return 0;
    var doTgov = somaIngressos(c.numero, 'F');
    return doTgov === null ? parseReais(c.v_liberado) : doTgov;
  }

  /** Contrapartida já depositada. Só existe no histórico. */
  function contrapartidaRecebidaDe(c) {
    return c ? (somaIngressos(c.numero, 'C') || 0) : 0;
  }

  /* ── Processos SEI ────────────────────────────────────────────────────── */

  /** Todos os processos SEI do convênio, do mais antigo ao mais recente.
   *
   *  O setor acumula processos na mesma célula da Emendas Senador (19 casos
   *  hoje), separados por quebra de linha, barra ou só espaços. O ÚLTIMO é o
   *  vigente; os anteriores continuam servindo para consulta, então são
   *  guardados em vez de descartados. */
  var RE_SEI = /\d{5}\.\d{6}\/\d{4}-\d{2}/g;

  function seisDe(c) {
    if (!c) return [];
    var achados = String(c.sei_todos || '').match(RE_SEI) || [];
    var manual = String(c.sei || '').trim();
    /* O que está na coluna N (manual) vale como o vigente: quem digitou ali
       pode saber de algo que a Emendas não registrou. Por isso ele vai para o
       fim da lista, mesmo que a Emendas tenha outro. */
    if (manual && achados.indexOf(manual) === -1) achados = achados.concat(manual);
    else if (manual && achados[achados.length - 1] !== manual) {
      achados = achados.filter(function (x) { return x !== manual; }).concat(manual);
    }
    return achados;
  }

  /** O processo vigente — o último da lista. */
  function seiVigenteDe(c) {
    var l = seisDe(c);
    return l.length ? l[l.length - 1] : '';
  }

  /* ── Contrapartida ────────────────────────────────────────────────────── */

  /** Situação da contrapartida de UM convênio.
   *
   *  Dois números que vêm de fontes diferentes:
   *    • previsto   — `valorContrapartida` da CGU, no documento de vigências
   *    • depositado — soma dos ingressos tipo "C" no histórico de repasses
   *
   *  Nem todo convênio tem contrapartida (23 dos 99 não têm). Para esses a
   *  função devolve `previsto: 0` e `situacao: 'sem'` — não é pendência, é
   *  ausência de obrigação, e tratar como pendência encheria o painel de
   *  alarme falso.
   *
   *  @param historico  o `historico_repasses` inteiro (mapa por número)
   *  @returns {{previsto,depositado,falta,pct,situacao}}
   *           situacao ∈ sem | quitada | parcial | nada
   */
  function contrapartidaDe(c) {
    var previsto = parseReais(c && c.v_contrapartida);
    var depositado = contrapartidaRecebidaDe(c);

    if (previsto <= 0) {
      return { previsto: 0, depositado: depositado, falta: 0, pct: 100,
               situacao: 'sem' };
    }
    /* Um centavo de folga: previsto e depositado vêm de fontes distintas e
       divergem no arredondamento — sem isso, convênio quitado aparecia
       devendo R$ 0,004. */
    var falta = Math.max(0, previsto - depositado);
    var situacao = falta <= 0.01 ? 'quitada' : (depositado > 0 ? 'parcial' : 'nada');
    return {
      previsto: previsto, depositado: depositado, falta: falta,
      pct: Math.min(100, Math.round(depositado / previsto * 100)),
      situacao: situacao
    };
  }

  /** Repasse FEDERAL que a União ainda não liberou.
   *
   *  previsto = `v_total`, que é o `valorTotalConvenio` da CGU. NÃO subtraia a
   *  contrapartida dele: conferido em 04/08/2026 contra o `valor_repasse` que
   *  o exec_financeiro coleta do Transferegov, os dois batem ao centavo em
   *  953168 (240.000.000,00), 973618 (156.180.000,00) e 992850
   *  (4.880.521,26) — ou seja, esse campo da CGU já é só a parte federal.
   *  Quem inclui a contrapartida é o `valor_global` do Transferegov, que o
   *  painel não usa.
   *
   *  liberado = soma dos ingressos tipo "F" do `historico_repasses`. Esta é a
   *  fonte mais atual que existe: vem do TRANSFEREGOV e a varredura das 08:30
   *  a atualiza todo dia útil. A CGU é a cômoda, não a correta — em
   *  04/08/2026 ela dava R$ 2,375 mi ao 969555 contra R$ 2,625 mi reais, e o
   *  `repasse_desembolsado` da execução financeira estava de 15/07, dizendo
   *  R$ 100,65 mi ao 953168 contra R$ 116,65 mi. Sem histórico para o
   *  convênio, cai no `v_liberado` da CGU.
   *
   *  Convênio FINALIZADO fica de fora: o que não veio até o fim não vem mais,
   *  e listá-lo como pendência transformaria histórico em cobrança.
   */
  function repasseDe(c) {
    var previsto = parseReais(c && c.v_total);
    var liberado = liberadoDe(c);

    if (previsto <= 0) {
      return { previsto: 0, liberado: liberado, falta: 0, pct: 100,
               situacao: 'sem' };
    }
    var falta = Math.max(0, previsto - liberado);
    /* Um real de folga: total e liberado vêm de campos distintos da CGU e
       divergem em centavos por arredondamento. */
    var situacao = falta <= 1 ? 'quitado' : (liberado > 0 ? 'parcial' : 'nada');
    return {
      previsto: previsto, liberado: liberado, falta: falta,
      pct: Math.min(100, Math.round(liberado / previsto * 100)),
      situacao: situacao
    };
  }

  /** Quem ainda tem repasse federal a receber, do maior saldo para o menor. */
  function repassesPendentes(convenios) {
    return (convenios || []).map(function (c) {
      return { c: c, rp: repasseDe(c) };
    }).filter(function (x) {
      if (calcStatus(x.c).st === 'finalizado') return false;
      return x.rp.situacao === 'parcial' || x.rp.situacao === 'nada';
    }).sort(function (a, b) { return b.rp.falta - a.rp.falta; });
  }

  function resumoRepasse(convenios) {
    var r = { sem: 0, quitado: 0, parcial: 0, nada: 0, falta: 0, previsto: 0,
              liberado: 0 };
    (convenios || []).forEach(function (c) {
      var rp = repasseDe(c);
      r[rp.situacao]++;
      r.previsto += rp.previsto;
      r.liberado += rp.liberado;
      if (calcStatus(c).st !== 'finalizado') r.falta += rp.falta;
    });
    return r;
  }

  /** Quem ainda deve contrapartida, do maior débito para o menor.
   *
   *  Convênio FINALIZADO fica de fora, pela MESMA razão já escrita no
   *  `repasseDe`: o que não entrou até o fim não entra mais, e listá-lo como
   *  pendência transforma histórico em cobrança.
   *
   *  A regra existia para o repasse e não tinha sido aplicada aqui — as duas
   *  funções são vizinhas no arquivo. O Ruan viu o efeito em 11/09/2026: o
   *  648107 aparecia em "Contrapartida a depositar" estando FINALIZADO e com
   *  a prestação de contas EM ANÁLISE. Cobrar R$ 312 mil de um convênio que
   *  já está prestando contas não é pendência, é ruído — e ruído no card de
   *  cobrança é o que faz o setor parar de olhar para ele.
   */
  function contrapartidasPendentes(convenios) {
    return (convenios || []).map(function (c) {
      return { c: c, cp: contrapartidaDe(c) };
    }).filter(function (x) {
      if (calcStatus(x.c).st === 'finalizado') return false;
      return x.cp.situacao === 'parcial' || x.cp.situacao === 'nada';
    }).sort(function (a, b) { return b.cp.falta - a.cp.falta; });
  }

  /** Contagem por situação, para os cartões de resumo. */
  function resumoContrapartida(convenios) {
    var r = { sem: 0, quitada: 0, parcial: 0, nada: 0, falta: 0, previsto: 0 };
    (convenios || []).forEach(function (c) {
      var cp = contrapartidaDe(c);
      r[cp.situacao]++;
      /* O QUE FALTA só conta para quem ainda pode depositar — mesma regra do
         `resumoRepasse` e do `contrapartidasPendentes`. O previsto continua
         somando tudo, porque ele descreve a carteira, não a cobrança. */
      if (calcStatus(c).st !== 'finalizado') r.falta += cp.falta;
      r.previsto += cp.previsto;
    });
    r.comObrigacao = r.quitada + r.parcial + r.nada;
    return r;
  }

  /* ── Coorte: legado (até 2022) x nova gestão (a partir de 2023) ───────── */

  /* O corte é a data de INÍCIO DE VIGÊNCIA, que a CGU devolve em
     `dataInicioVigencia` e o main.py publica como `vigencia_inicio`. Em
     03/08/2026 ela foi conferida contra as abas "ATE 2022 VIGENTES" e
     "A PARTIR DE 2023.01.01" da planilha oficial Emendas Senador: 94 dos 98
     convênios, zero divergências. Os 4 restantes são propostas ainda não
     assinadas — não têm data de início em lugar nenhum, nem na CGU nem no
     Transferegov, e por isso formam uma terceira categoria em vez de serem
     empurrados para um dos lados. */
  var CORTE_GESTAO = 2023;

  /** @returns {'legado'|'nova'|'proposta'} */
  function gestaoDe(c) {
    var d = parseDateBR(c && (c.vigencia_inicio || c.vigencia_inicio_fmt));
    if (!d) return 'proposta';
    return d.getFullYear() >= CORTE_GESTAO ? 'nova' : 'legado';
  }

  /** Eficiência em CONCLUIR, por coorte.
   *
   *  A pergunta que este número responde: a nova gestão conclui mais fácil
   *  que o legado? A hipótese do IDEPI é que sim, por ter menos pendências
   *  de origem. Mas a PRIORIDADE é liquidar os antigos — então o que
   *  interessa acompanhar é o percentual do LEGADO subindo, não o da nova
   *  sendo maior. Um legado parado é o alerta, mesmo com a nova indo bem. */
  function resumoGestao(convenios) {
    var base = { total: 0, finalizados: 0, vigentes: 0, vencidos: 0, pct: 0 };
    var r = {
      legado:   Object.assign({}, base),
      nova:     Object.assign({}, base),
      proposta: Object.assign({}, base)
    };
    (convenios || []).forEach(function (c) {
      var g = r[gestaoDe(c)];
      g.total++;
      var st = calcStatus(c).st;
      if (st === 'finalizado') g.finalizados++;
      else if (st === 'vencido') g.vencidos++;
      else g.vigentes++;
    });
    ['legado', 'nova', 'proposta'].forEach(function (k) {
      r[k].pct = r[k].total ? Math.round(r[k].finalizados / r[k].total * 100) : 0;
    });
    return r;
  }

  /** Convênios travados por cláusula suspensiva, com o prazo de resolução.
   *  Ordena pelos que vencem primeiro — é o que precisa de cobrança. */
  function travadosPorSuspensiva(convenios) {
    return (convenios || []).filter(function (c) {
      return REGEX_SUSPENSIVA.test(norm(c.sit_contrat_tgov));
    }).map(function (c) {
      var d = parseDateBR(c.vigencia_suspensiva);
      return { c: c, data: d, dias: d ? diasAte(d) : null };
    }).sort(function (a, b) {
      if (a.data && b.data) return a.data - b.data;
      return a.data ? -1 : 1;
    });
  }

  var REGEX_SUSPENSIVA = /clausula\s*suspensiva|liminar\s*judicial/;

  /* ── Indicador EX-01 (FiscalGov) ──────────────────────────────────────── */

  function temMedicao(c) {
    return String(c.medicao || c.col_p || '').trim().toUpperCase().indexOf('SIM') === 0;
  }
  function temPagamento(c) {
    return String(c.pagamento || c.col_q || '').trim().toUpperCase().indexOf('SIM') === 0;
  }
  /** Movimentação CANCELADA não é dinheiro que saiu — fica fora de toda soma.
   *  Ela continua aparecendo na LISTA, com a situação à vista; o que não pode
   *  é entrar em total. Descoberto em 05/08/2026: no 838065 a soma das linhas
   *  de tributo passava R$ 2.851,20 do (bruto − líquido) dos pagamentos, e
   *  esses R$ 2.851,20 eram exatamente a única linha cancelada da tela. */
  function movCancelada(m) {
    return /cancel/i.test(String((m && m.situacao) || ''));
  }
  /* ── PARADA: quanto tempo sem execução financeira ───────────────────────
   *  Os prazos não são estéticos, são exigência do concedente/mandatária:
   *    90 dias  → justificativa obrigatória
   *    180 dias → nova justificativa
   *    360 dias → risco de perda do convênio (nunca aconteceu até 2026)
   *  A data vem de `ultima_mov` no painel/exec_index, que é o último
   *  PAGAMENTO — ingresso e aplicação não são execução. */
  var FAIXAS_PARADA = [
    { id: 'risco',    dias: 360, rotulo: 'Risco de perda',   cor: '#ef4444' },
    { id: 'grave',    dias: 180, rotulo: '2ª justificativa', cor: '#f97316' },
    { id: 'justifica',dias:  90, rotulo: 'Justificativa',    cor: '#eab308' },
    { id: 'ok',       dias:   0, rotulo: 'Em dia',           cor: '#22c55e' }
  ];

  /** {dias, faixa, data} do instrumento, ou null quando não se aplica.
   *  Instrumento encerrado ou que nunca movimentou não entra: parada
   *  pressupõe execução em curso que parou. */
  function paradaDe(c) {
    if (!c || isFinalizado(c)) return null;
    var data = c.ultima_mov || '';
    if (!data) return null;
    var d = parseDateBR(data);
    if (!d) return null;
    /* NÃO usar diasAtras(): ela devolve TEXTO ("há 1476 dias"), para legenda.
       Comparar esse texto com 90 dá sempre falso e todo mundo aparece "em dia"
       — foi o que aconteceu na primeira versão deste card. */
    var dias = -diasAte(d);
    if (dias === null || isNaN(dias) || dias < 0) return null;
    var faixa = FAIXAS_PARADA[FAIXAS_PARADA.length - 1];
    for (var i = 0; i < FAIXAS_PARADA.length; i++) {
      if (dias >= FAIXAS_PARADA[i].dias) { faixa = FAIXAS_PARADA[i]; break; }
    }
    return { dias: dias, faixa: faixa, data: data };
  }

  /** Os parados há 90 dias ou mais, do mais antigo para o mais recente. */
  function paradosSemExecucao(lista) {
    return (lista || []).map(function (c) {
      var p = paradaDe(c);
      return p ? { c: c, dias: p.dias, faixa: p.faixa, data: p.data } : null;
    }).filter(function (x) {
      return x && x.faixa.id !== 'ok';
    }).sort(function (a, b) { return b.dias - a.dias; });
  }

  /** Contagem por faixa, para os cartões do topo. */
  function resumoParada(lista) {
    var r = { ok: 0, justifica: 0, grave: 0, risco: 0, sem_dado: 0 };
    (lista || []).forEach(function (c) {
      var p = paradaDe(c);
      if (!p) { r.sem_dado++; return; }
      r[p.faixa.id]++;
    });
    return r;
  }
  /* ── EX-01: de quem SE COBRA relatório fotográfico ──────────────────────
   *  Em 06/08/2026 a SEPLAN cobrou 29 instrumentos e o setor devolveu dois
   *  que não cabiam: o 907038 ainda não tem AIO (obra não começou) e o
   *  907033 não tem AIO nem recurso federal. Cobrar foto de obra que não
   *  começou gasta o crédito do indicador — e o painel tem como saber.
   *
   *  Dois filtros, nesta ordem:
   *    1. sem recurso federal recebido → não se aplica;
   *    2. recurso recebido mas obra não iniciada → ainda não se aplica.
   *
   *  "Obra iniciada" sai da execução coletada (pagamento, nota fiscal ou
   *  execução física > 0) e, na falta dela, das colunas manuais da planilha.
   *  A coleta é mais confiável: coluna manual não se atualiza sozinha. */
  function obraIniciada(c) {
    if (!c) return false;
    if ((c.qtd_mov || 0) > 0 || (c.qtd_nf || 0) > 0) return true;
    if (parseFloat(c.exec_fisica_pct || 0) > 0) return true;
    /* Sem dado de execução no índice, cai no que a planilha diz. */
    if (c.qtd_mov === undefined && c.qtd_nf === undefined) {
      return temMedicao(c) || temPagamento(c);
    }
    return false;
  }

  /** Por que o EX-01 não se aplica a este instrumento — ou null se se aplica.
   *
   *  ATENÇÃO — só o filtro de RECURSO está ativo. O de "obra não iniciada"
   *  ficou desligado em 06/08/2026: usá-lo como proxy da AIO estava errado.
   *  O 907035 e o 907015 já têm AIO e recurso, logo já devem ter foto, mas
   *  como ainda não pagaram nada o proxy os excluía — o painel deixaria de
   *  cobrar quem tem obrigação. Errar para o lado de cobrar a mais é menos
   *  grave do que dispensar quem deve.
   *
   *  A AIO de verdade está no Transferegov em Instrumentos Contratuais >
   *  Detalhar > Checklist, e a coleta ainda não a lê. Quando ler, este filtro
   *  volta usando o dado, não a inferência. */
  /** O Transferegov procurou este instrumento e NÃO achou.
   *
   *  É diferente de "ainda não foi verificado": o tgov_monitor escreve
   *  "Não encontrado" nas colunas O, P e Q quando a consulta roda e volta
   *  vazia. Instrumento que nunca foi lido tem as colunas em branco, e este
   *  teste não o pega — de propósito, senão os recém-cadastrados entrariam
   *  aqui só por serem novos. O caso real é o 648107 (FUNASA, vencido desde
   *  2019, PCF manual): não há obra em execução para fotografar. */
  function foraDoTransferegov(c) {
    if (norm(c && c.foto_app).indexOf('nao encontrado') === -1) return false;
    /* Contraprova (30/09/2026): se o Transferegov devolveu a SITUAÇÃO do
       instrumento, ele existe lá, e o "Não encontrado" da coluna O é falha
       de leitura. Foi o caso de 22 instrumentos na rodada de 28/09, com a
       rede caindo: todos saíam da cobrança do EX-01. A SEPLAN cobrou seis
       deles. Errar cobrando é menos grave que dispensar quem deve. */
    var sit = norm(c && c.situacao_tgov).replace(/[—\-\s]/g, '');
    return !sit || sit === 'erro';
  }

  /** Cláusula suspensiva ativa = ainda em fase de PROJETO.
   *
   *  Regra do setor, 20/08/2026: com a cláusula de pé, o projeto ainda vai
   *  ser aprovado, depois licitado, depois contratado — e só então sai a AIO.
   *  Recurso pode já ter entrado (o 992850 e o 992940 receberam), e por isso
   *  o teste vem ANTES do de recurso: o dinheiro em conta não antecipa uma
   *  obra que ainda não pode começar.
   *
   *  Cobrar foto aí é cobrar de obra que não existe, e cada cobrança indevida
   *  gasta o crédito do indicador — foi o que aconteceu em 06/08/2026 com os
   *  dois que a SEPLAN devolveu. */
  function emSuspensivaAtiva(c) {
    return REGEX_SUSPENSIVA.test(norm(c && c.sit_contrat_tgov));
  }

  function motivoNaoAplica(c) {
    if (!c || isFinalizado(c)) return null;
    if (foraDoTransferegov(c)) return 'fora_tgov';
    if (emSuspensivaAtiva(c))  return 'em_suspensiva';
    if (!(liberadoDe(c) > 0)) return 'sem_recurso';
    if (c.tem_aio === false)  return 'sem_aio';   // só quando a coleta souber
    return null;
  }
  var ROTULO_NAO_APLICA = {
    fora_tgov:     'O Transferegov não encontra o instrumento',
    em_suspensiva: 'Em cláusula suspensiva — ainda em projeto',
    sem_recurso:   'Sem recurso federal recebido',
    sem_aio:       'Sem AIO emitida'
  };

  /** Apto ao EX-01 = vigente, com recurso recebido e obra iniciada. */
  function isApto(c) {
    return !isFinalizado(c) && motivoNaoAplica(c) === null;
  }
  /** Em projeto = vigente e ainda não apto (sem recurso ou sem início). */
  function isProjeto(c) {
    return !isFinalizado(c) && motivoNaoAplica(c) !== null;
  }
  /** Normaliza NFD antes de comparar: "NÃO" chega de formas diferentes. */
  function temFoto(c) {
    var v = String(c.foto_app || c.rel_fotografico || c.col_o || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
    return v.indexOf('SIM') === 0;
  }

  /** Métricas agregadas do EX-01 sobre uma lista de convênios. */
  /** Junta ao convênio os campos da coleta de execução que as regras do EX-01
   *  e do card de parada precisam.
   *
   *  MORA AQUI, e não numa página, porque quem NÃO chama isto calcula o EX-01
   *  com dado faltando — e sem `tem_aio` a regra nunca dispensa ninguém. Foi
   *  exatamente o que aconteceu: o fiscalgov.html juntava, o index.html não, e
   *  o Painel Geral mostrava 47 aptos e 0 sem AIO contra 45 e 2 do FiscalGov,
   *  voltando a cobrar foto do 907033 e do 907038 (07/08/2026). Mesma função
   *  de classificação nos dois lados; o que divergia era a ENTRADA. */
  function juntarExecucao(conv) {
    if (!IDEPI.dados || !IDEPI.dados.execIndice) return Promise.resolve(conv);
    return IDEPI.dados.execIndice().then(function (idx) {
      var porNum = {};
      ((idx && idx.instrumentos) || []).forEach(function (e) {
        porNum[String(e.numero || '').trim()] = e;
      });
      (conv || []).forEach(function (c) {
        var e = porNum[String(c.numero || '').trim()];
        if (!e) return;
        c.qtd_mov         = e.qtd_mov || 0;
        c.qtd_nf          = e.qtd_nf  || 0;
        c.exec_fisica_pct = e.exec_fisica_pct || 0;
        c.ultima_mov      = e.ultima_mov || '';
        /* Só copia quando a coleta respondeu. Ausente é "não sei", e nesse
           caso o instrumento continua sendo cobrado — dispensar por falta de
           dado é pior do que cobrar a mais. */
        if (e.tem_aio !== undefined) { c.tem_aio = e.tem_aio; c.aio_data = e.aio_data || ''; }
        /* MANDATÁRIA e TIPO só existem no registro de execução — vêm do
           Transferegov, e a CGU não tem nem um nem outro. Sem esta cópia, o
           filtro por mandatária do vigencias.html lia um campo que nunca
           chegava e vinha sempre vazio, embora os 41 contratos de repasse
           tenham Caixa desde sempre. Não sobrescreve o que a planilha já
           trouxe: dado da vigência manda. */
        if (!c.mandataria && e.mandataria) c.mandataria = e.mandataria;
        if (!c.tipo_instrumento && e.tipo_instrumento) {
          c.tipo_instrumento = e.tipo_instrumento;
        }
      });
      return conv;
    }).catch(function () { return conv; });   /* sem execução, segue pela planilha */
  }

  /** Instrumento cancelado/anulado não é "vigente" para o indicador: ele não
   *  vai gerar foto nem obra. Ficava só no fiscalgov.html; passou para cá para
   *  os dois lados contarem igual por construção. */
  var REGEX_FORA_EX01 = /cancelad|anulad|sem\s*dados/;

  /* PRIMEIRO filtro (Ruan, 30/09/2026): "se o instrumento não está mais em
     execução, não tem como tirar foto". Só a situação escrita não bastava:
     899530, 648107 e 644411 dizem "Normal"/"Adimplente" e a vigência acabou
     em 2026, 2019 e 2016; entravam como aptos e eram cobrados. Quem decide é
     o status do próprio painel (calcStatus): só a vigência CORRENDO entra. */
  var ST_EM_EXECUCAO = { normal: 1, alerta: 1, atencao: 1, critico: 1 };
  function vigentesEX01(convenios) {
    return (convenios || []).filter(function (c) {
      if (!ST_EM_EXECUCAO[calcStatus(c).st]) return false;
      if (isFinalizado(c)) return false;
      return !REGEX_FORA_EX01.test(norm(c.situacao));
    });
  }

  /* ── EX-01 OFICIAL (SURPI) e FOTO DESATUALIZADA (30/09/2026) ──────────────
   *  O informativo da SURPI de setembro/2026 define o EX-01 do IDTRU-DL como
   *  "instrumentos que utilizam o app ÷ instrumentos VIGENTES", e diz que a
   *  exigência não é só para obra. O número que o painel mostrava até aqui é
   *  outro: aptos com foto ÷ aptos, que tira quem ainda não pode ter obra. Os
   *  dois servem, para perguntas diferentes, e a tela mostra os dois:
   *    OFICIAL   — como o IDTRU-DL vai medir o IDEPI;
   *    COBRANÇA  — de quem faz sentido cobrar foto hoje.
   *  "Vigente" para a SURPI é o que aparece no app, e o informativo lista as
   *  situações: Em execução, Aguardando Prestação de Contas, Prestação de
   *  Contas em Análise, em Complementação, Comprovada em Análise e
   *  Inadimplente. Lidas da situação do Transferegov (coluna T); sem ela, a
   *  da CGU. */
  var REGEX_VIGENTE_SURPI = /em\s*execucao|aguardando\s*prestacao\s*de\s*contas|prestacao\s*de\s*contas\s*(em\s*analise|em\s*complementacao|comprovada\s*em\s*analise)|inadimplent/;
  function vigenteSurpi(c) {
    var sit = norm(c && c.situacao_tgov).replace(/^[—\-\s]+$/, '');
    if (!sit || sit === 'erro') sit = norm(c && c.situacao);
    return REGEX_VIGENTE_SURPI.test(sit);
  }
  function resumoEX01Oficial(convenios) {
    var vig = (convenios || []).filter(vigenteSurpi);
    var comApp = vig.filter(temFoto).length;
    return {
      vigentes: vig.length,
      comApp: comApp,
      semApp: vig.length - comApp,
      pct: vig.length ? Math.round(comApp / vig.length * 100) : 0
    };
  }

  /* A SEPLAN cobra quem tem foto ANTIGA ("última fiscalização em março"):
   *  foto existe, fiscalização parou. A data vem do tgov_monitor (coluna AI,
   *  a foto mais recente do Relatório Fotográfico). O limite foi CALIBRADO
   *  na lista que a SEPLAN mandou em 30/09/2026, contra as datas colhidas no
   *  mesmo dia: o caso mais recente que ela marcou tinha 88 dias (967173), e
   *  ela NÃO marcou o 907050 (65 dias) nem o 946258 (72). O corte dela fica
   *  entre 72 e 88; 80 fica no meio. A primeira versão usava 60 e acusaria
   *  dois que a SEPLAN considera em dia. */
  var DIAS_FOTO_DESATUALIZADA = 80;
  function diasDesdeUltimaFoto(c) {
    var d = parseDateBR(c && c.ultima_foto);
    return d ? Math.floor((hoje() - d) / 86400000) : null;
  }
  function fotoDesatualizada(c) {
    var d = diasDesdeUltimaFoto(c);
    return temFoto(c) && d !== null && d > DIAS_FOTO_DESATUALIZADA;
  }

  function resumoEX01(convenios) {
    var vigentes = vigentesEX01(convenios);
    var aptos = vigentes.filter(isApto).length;
    var comFoto = vigentes.filter(function (c) { return isApto(c) && temFoto(c); }).length;
    var semRecurso = 0, semInicio = 0;
    vigentes.forEach(function (c) {
      var m = motivoNaoAplica(c);
      if (m === 'sem_recurso') semRecurso++;
      else if (m === 'sem_aio') semInicio++;
    });
    return {
      vigentes: vigentes.length,
      emProjeto: vigentes.filter(isProjeto).length,
      semRecurso: semRecurso,
      semInicio: semInicio,
      aptos: aptos,
      comFoto: comFoto,
      semFoto: aptos - comFoto,
      pct: aptos > 0 ? Math.round(comFoto / aptos * 100) : 0
    };
  }

  /* ── Ingressos de recurso ─────────────────────────────────────────────── */

  /**
   * Normaliza o tipo de um ingresso.
   * O campo `tipo` foi gravado com dois vocabulários diferentes ao longo do
   * projeto e os dois convivem no dados.json:
   *   • classificar_e_migrar.py (planilha, formato triplete) → "F" / "C"
   *   • monitor_repasse.py (detecção automática)            → "federal" / "planilha"
   * Esta função entende os dois e devolve sempre "F" (federal — OB do SIAFI)
   * ou "C" (contrapartida — depósito do convenente).
   */
  function tipoIngresso(ing) {
    var t = norm(ing && ing.tipo);
    if (t === 'f' || t === 'federal') return 'F';
    if (t === 'c' || t === 'contrapartida') return 'C';
    // "planilha" e vazio = importado sem classificação → tratamos como federal,
    // que é a origem da esmagadora maioria dos ingressos.
    return 'F';
  }

  function rotuloTipoIngresso(ing) {
    return tipoIngresso(ing) === 'C' ? 'Contrapartida' : 'Federal';
  }

  /* ── DOM ───────────────────────────────────────────────────────────────── */

  function $(id) { return document.getElementById(id); }

  /** Escreve texto num elemento se ele existir (evita erro em página sem o id). */
  function setTxt(id, valor) {
    var el = $(id);
    if (el) el.textContent = valor;
    return el;
  }
  function setHtml(id, valor) {
    var el = $(id);
    if (el) el.innerHTML = valor;
    return el;
  }

  function esconderOverlay() {
    var el = $('overlay') || document.querySelector('.overlay');
    if (el) el.classList.add('hide');
  }

  /* ── TELA CHEIA ────────────────────────────────────────────────────────── */

  function toggleFullscreen(elOuId) {
    var el = typeof elOuId === 'string' ? $(elOuId) : elOuId;
    if (!el) return;
    var ativo = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement;
    if (!ativo) {
      var req = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen;
      if (req) req.call(el);
    } else {
      var sai = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen;
      if (sai) sai.call(document);
    }
  }

  /** Mantém o rótulo do botão coerente com o estado de tela cheia. */
  function ligarBotaoFullscreen(idBotao) {
    function sync() {
      var btn = $(idBotao);
      if (!btn) return;
      var ativo = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement);
      var html = ativo
        ? '<i class="fa-solid fa-compress"></i> Sair'
        : '<i class="fa-solid fa-expand"></i> Tela cheia';
      if (btn.innerHTML !== html) btn.innerHTML = html;
    }
    ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange'].forEach(function (ev) {
      document.addEventListener(ev, sync);
    });
    sync();
  }

  /* ── JANELA POR CIMA (modal) ───────────────────────────────────────────────
     Uma janela de cada vez, sem recarregar a página. Fecha no X, no clique
     FORA do cartão e no Esc — as três formas que quem usa tenta.

     Duas armadilhas já pagas no projeto, e por isso escritas aqui em vez de
     em cada página:

     1. TELA CHEIA. Quase todos os painéis têm botão de tela cheia, e o
        navegador desenha o elemento em fullscreen POR CIMA de tudo: um
        `position:fixed` pendurado no <body> simplesmente não aparece, sem
        erro nenhum. Por isso a janela entra em `fullscreenElement || body`.
        Mesmo defeito do balão de empresa (13/08/2026).

     2. FECHAR NO CLIQUE FORA. O ouvinte tem de olhar o ALVO do clique, não
        só onde ele caiu: sem `card.contains`, arrastar para selecionar um
        texto de dentro do cartão e soltar sobre o fundo fecha a janela na
        cara de quem lia. Por isso só o clique cujo alvo É o fundo fecha. */

  var _modalAberta = null;

  function fecharModal() {
    if (!_modalAberta) return;
    document.removeEventListener('keydown', _modalEsc, true);
    if (_modalAberta.parentNode) _modalAberta.parentNode.removeChild(_modalAberta);
    _modalAberta = null;
  }

  function _modalEsc(e) {
    if (e.key === 'Escape' || e.key === 'Esc') fecharModal();
  }

  /** abrirModal('Ficha do instrumento', '<div>...</div>') → o elemento do fundo.
      O HTML do corpo é montado por quem chama; esta função é só a casca. */
  function abrirModal(titulo, htmlCorpo) {
    fecharModal();                       // nunca duas empilhadas

    var fundo = document.createElement('div');
    fundo.className = 'mdl-fundo';
    fundo.setAttribute('role', 'dialog');
    fundo.setAttribute('aria-modal', 'true');
    fundo.setAttribute('aria-label', titulo || 'Detalhes');

    var card = document.createElement('div');
    card.className = 'mdl-card';
    card.innerHTML =
      '<div class="mdl-head">' +
        '<h3>' + esc(titulo || '') + '</h3>' +
        '<button class="mdl-x" type="button" aria-label="Fechar">' +
          '<i class="fa-solid fa-xmark"></i></button>' +
      '</div>' +
      '<div class="mdl-corpo"></div>';
    card.querySelector('.mdl-corpo').innerHTML = htmlCorpo || '';
    card.querySelector('.mdl-x').addEventListener('click', fecharModal);

    /* Só fecha quando o alvo É o fundo — clique nascido dentro do cartão e
       terminado fora não conta. */
    fundo.addEventListener('click', function (e) {
      if (e.target === fundo) fecharModal();
    });

    fundo.appendChild(card);
    (document.fullscreenElement || document.body).appendChild(fundo);
    document.addEventListener('keydown', _modalEsc, true);

    _modalAberta = fundo;
    return fundo;
  }

  /* ── TOAST ─────────────────────────────────────────────────────────────── */

  function toast(msg) {
    var t = $('copyToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'copyToast';
      t.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);' +
        'bottom:calc(24px + env(safe-area-inset-bottom,0px));background:#0f1f3d;color:#fff;' +
        'padding:11px 18px;border-radius:10px;font-size:12.5px;z-index:9500;' +
        'box-shadow:0 8px 26px rgba(0,0,0,.4);opacity:0;transition:opacity .2s;' +
        'pointer-events:none;max-width:90vw;text-align:center';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.opacity = '1';
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(function () {
      t.style.opacity = '0';
      t.classList.remove('show');
    }, 2200);
  }

  function copiar(texto, aviso) {
    aviso = aviso || texto + ' copiado!';
    if (!texto || texto === '—') return;
    /* O caminho clássico PRIMEIRO (01/10/2026): responde na hora, dentro do
       clique. A API moderna pode ficar pendurada esperando permissão, sem
       responder nem recusar (visto no Chrome), e o botão parecia morto. Ela
       fica de reserva para quando o clássico não existir. */
    var el = document.createElement('textarea');
    el.value = texto;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    var foi = false;
    try { foi = document.execCommand('copy'); } catch (e) { foi = false; }
    document.body.removeChild(el);
    if (foi) { toast(aviso); return; }
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(texto).then(function () { toast(aviso); }, function () {});
  }

  /* ── EXPORTAÇÃO ────────────────────────────────────────────────────────── */

  /** Data de hoje no formato usado nos nomes de arquivo: DD-MM-AAAA. */
  function carimboData() {
    var d = new Date();
    return String(d.getDate()).padStart(2, '0') + '-' +
           String(d.getMonth() + 1).padStart(2, '0') + '-' + d.getFullYear();
  }

  /** Envolve a geração de um .xlsx com estado de "Gerando..." no botão. */
  function comBotaoOcupado(idBotao, htmlOriginal, tarefa) {
    var btn = $(idBotao);
    if (btn) {
      btn.classList.add('loading');
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Gerando...';
    }
    setTimeout(function () {
      try {
        tarefa();
      } catch (e) {
        alert('Erro ao gerar o arquivo: ' + e.message);
      } finally {
        if (btn) {
          btn.classList.remove('loading');
          btn.innerHTML = htmlOriginal;
        }
      }
    }, 50);
  }

  /* ══════════════════════════════════════════════════════════════════════
     LEITURA DE TEXTO LONGO E TABELAS EM CARTÃO

     Os objetos dos convênios passam de 100 caracteres. As tabelas cortavam
     tudo numa linha, e o texto completo só aparecia no `title`, com o mouse
     em cima — ou seja, era inacessível no celular, que não tem hover.

     Duas funções resolvem isso para o painel inteiro, sem que cada página
     precise se preocupar:
       • ligarTextosExpansiveis — um toque abre o texto ali mesmo;
       • rotularTabelas — copia o cabeçalho da coluna para cada célula, que é
         o que permite à tabela virar cartão legível no celular (ver app.css).
     ══════════════════════════════════════════════════════════════════════ */

  /**
   * Marca quais elementos .txt-exp realmente têm texto escondido.
   * Sem essa medição, a setinha apareceria em textos curtos também —
   * prometendo um conteúdo que não existe.
   */
  function medirTextos(raiz) {
    (raiz || document).querySelectorAll('.txt-exp').forEach(function (el) {
      if (el.classList.contains('aberto')) return;
      var cortado = el.scrollHeight > el.clientHeight + 1;
      el.setAttribute('data-cortado', cortado ? '1' : '0');
      if (cortado && !el.getAttribute('title')) {
        // Mantemos o title como reforço no desktop, mas ele deixou de ser
        // o único caminho: o toque abre o texto em qualquer aparelho.
        el.setAttribute('title', 'Toque para ler o texto completo');
      }
    });
  }

  /** Um clique/toque em .txt-exp abre ou fecha o texto completo. */
  function ligarTextosExpansiveis() {
    document.addEventListener('click', function (ev) {
      var alvo = ev.target.closest && ev.target.closest('.txt-exp');
      if (!alvo) return;

      // Medimos na hora do clique, sempre. A medida guardada pode ter ficado
      // velha — a coluna muda de largura ao recolher o menu, ao girar o
      // celular ou quando a fonte termina de carregar. Uma leitura a mais é
      // barata; um toque que não faz nada é péssimo.
      if (!alvo.classList.contains('aberto')) {
        alvo.setAttribute('data-cortado',
          alvo.scrollHeight > alvo.clientHeight + 1 ? '1' : '0');
        if (alvo.getAttribute('data-cortado') !== '1') return;
      }

      // Não deixa o clique subir para a linha da tabela: em vigencias.html e
      // ingressos.html a linha inteira abre um painel de detalhe, e as duas
      // coisas disparando juntas confundem.
      ev.stopPropagation();
      alvo.classList.toggle('aberto');
    }, true);

    // Recalcula quando a largura muda. Usamos ResizeObserver, não o evento
    // 'resize' da janela: recolher o menu lateral, girar o celular ou o
    // carregamento tardio da fonte mudam a largura da coluna SEM que a janela
    // mude de tamanho — e nesses casos a setinha ficaria mentindo.
    var alvoMedida = document.querySelector('.scroll') || document.body;
    var t;
    function remedir() {
      clearTimeout(t);
      t = setTimeout(function () { medirTextos(alvoMedida); }, 150);
    }
    if (window.ResizeObserver) {
      new ResizeObserver(remedir).observe(alvoMedida);
    } else {
      window.addEventListener('resize', remedir);
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(remedir);

    // Nem todo texto longo está numa tabela — a lista "Últimos ingressos" e os
    // painéis laterais também têm. Observamos a área de conteúdo inteira para
    // que qualquer bloco recém-renderizado ganhe a setinha de "abre aqui".
    var area = document.querySelector('.scroll') || document.body;
    var t2;
    new MutationObserver(function () {
      clearTimeout(t2);
      t2 = setTimeout(function () { medirTextos(area); }, 80);
    }).observe(area, { childList: true, subtree: true });
  }

  /**
   * Copia o texto de cada <th> para o data-rotulo das células da coluna.
   * É o que faz a tabela virar cartão no celular sem repetir os nomes das
   * colunas em cada página. Continua valendo depois de cada novo render,
   * porque observamos o <tbody>.
   */
  function rotularTabelas(seletor) {
    var tabelas = document.querySelectorAll(seletor || 'table.tbl-cards');

    tabelas.forEach(function (tab) {
      var corpo = tab.querySelector('tbody');
      if (!corpo) return;

      function carimbar() {
        var titulos = Array.prototype.map.call(
          tab.querySelectorAll('thead th'),
          function (th) {
            // Copiamos o cabeçalho sem os enfeites: o ícone de ajuda (.th-info)
            // e as setas de ordenação viram lixo quando o texto vira rótulo de
            // campo no cartão ("Suspensiva ℹ" em vez de "Suspensiva").
            var limpo = th.cloneNode(true);
            limpo.querySelectorAll('.th-info, .sort-ind, i').forEach(function (e) { e.remove(); });
            return limpo.textContent.replace(/\s+/g, ' ').trim();
          }
        );

        Array.prototype.forEach.call(corpo.rows, function (linha) {
          // Linhas de detalhe e mensagens de vazio usam colspan: não são
          // campos de um registro, não recebem rótulo.
          if (linha.cells.length === 1 && linha.cells[0].hasAttribute('colspan')) return;

          Array.prototype.forEach.call(linha.cells, function (celula, i) {
            if (celula.hasAttribute('data-rotulo')) return;
            celula.setAttribute('data-rotulo', titulos[i] || '');
          });
        });

        medirTextos(corpo);
      }

      carimbar();
      new MutationObserver(carimbar).observe(corpo, { childList: true });
    });
  }

  function iniciarLeitura() {
    ligarTextosExpansiveis();
    rotularTabelas();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarLeitura);
  } else {
    iniciarLeitura();
  }

  /* ── EXPORTA ───────────────────────────────────────────────────────────── */
  IDEPI.medirTextos = medirTextos;
  IDEPI.rotularTabelas = rotularTabelas;
  IDEPI.parseDateBR = parseDateBR;
  IDEPI.parseDate = parseDateBR;      // alias usado por vigencias.html
  IDEPI.hoje = hoje;
  IDEPI.diasAte = diasAte;
  IDEPI.diasAtras = diasAtras;
  IDEPI.norm = norm;
  IDEPI.esc = esc;
  IDEPI.parseReais = parseReais;
  IDEPI.fmtNum = fmtNum;
  IDEPI.fmtReais = fmtReais;
  IDEPI.fmtCompacto = fmtCompacto;
  IDEPI.REGEX_FIN = REGEX_FIN;
  IDEPI.isFinalizado = isFinalizado;
  IDEPI.aguardaPrestacao = aguardaPrestacao;
  IDEPI.calcStatus = calcStatus;
  IDEPI.faseDe = faseDe;
  IDEPI.municipioExtra = municipioExtra;
  IDEPI.seisDe = seisDe;
  IDEPI.seiVigenteDe = seiVigenteDe;
  IDEPI.usarHistorico = usarHistorico;
  IDEPI.contaDe       = contaDe;
  IDEPI.casaConta     = casaConta;
  IDEPI.liberadoDe = liberadoDe;
  IDEPI.contrapartidaRecebidaDe = contrapartidaRecebidaDe;
  IDEPI.repasseDe = repasseDe;
  IDEPI.repassesPendentes = repassesPendentes;
  IDEPI.resumoRepasse = resumoRepasse;
  IDEPI.contrapartidaDe = contrapartidaDe;
  IDEPI.contrapartidasPendentes = contrapartidasPendentes;
  IDEPI.resumoContrapartida = resumoContrapartida;
  IDEPI.faixaFase = faixaFase;
  IDEPI.legendaFases = legendaFases;
  IDEPI.isPAC = isPAC;
  IDEPI.concedenteDe = concedenteDe;
  IDEPI.orgaoExecutorDe = orgaoExecutorDe;
  IDEPI.FASES = FASES;
  IDEPI.gestaoDe = gestaoDe;
  IDEPI.resumoGestao = resumoGestao;
  IDEPI.travadosPorSuspensiva = travadosPorSuspensiva;
  IDEPI.temMedicao = temMedicao;
  IDEPI.temPagamento = temPagamento;
  IDEPI.movCancelada = movCancelada;
  IDEPI.FAIXAS_PARADA = FAIXAS_PARADA;
  IDEPI.paradaDe = paradaDe;
  IDEPI.paradosSemExecucao = paradosSemExecucao;
  IDEPI.resumoParada = resumoParada;
  IDEPI.obraIniciada = obraIniciada;
  IDEPI.motivoNaoAplica = motivoNaoAplica;
  IDEPI.ROTULO_NAO_APLICA = ROTULO_NAO_APLICA;
  IDEPI.isApto = isApto;
  IDEPI.isProjeto = isProjeto;
  IDEPI.temFoto = temFoto;
  IDEPI.resumoEX01 = resumoEX01;
  IDEPI.juntarExecucao = juntarExecucao;
  IDEPI.vigentesEX01 = vigentesEX01;
  IDEPI.vigenteSurpi = vigenteSurpi;
  IDEPI.resumoEX01Oficial = resumoEX01Oficial;
  IDEPI.DIAS_FOTO_DESATUALIZADA = DIAS_FOTO_DESATUALIZADA;
  IDEPI.diasDesdeUltimaFoto = diasDesdeUltimaFoto;
  IDEPI.fotoDesatualizada = fotoDesatualizada;
  IDEPI.tipoIngresso = tipoIngresso;
  IDEPI.rotuloTipoIngresso = rotuloTipoIngresso;
  IDEPI.$ = $;
  IDEPI.setTxt = setTxt;
  IDEPI.setHtml = setHtml;
  IDEPI.esconderOverlay = esconderOverlay;

  /* ══════════════════════════════════════════════════════════════════════
     FICHA DO INSTRUMENTO — compartilhada por todos os painéis

     Nasceu dentro do execucao.html em 17/08/2026, quando a execução
     financeira virou a página principal do instrumento. Subiu para cá em
     19/08 porque os outros painéis precisavam dela: quem está filtrando
     Vigências por fiscal não deveria trocar de página só para saber com quem
     se fala sobre aquele convênio.

     O NÚMERO CONTINUA NAVEGANDO para execucao.html — decisão do Felipe em
     17/08, e mudá-la aqui seria contrariá-la de lado. A ficha ganhou botão
     PRÓPRIO ao lado do número: quem quer o instrumento inteiro clica no
     número; quem só quer município, fiscal e contato abre a ficha e continua
     onde estava, com os filtros intactos.

     AS FONTES são injetadas pela página, porque cada painel carrega um
     conjunto diferente de dados. Ninguém aqui sabe o nome das variáveis de
     lá — só a ordem de preferência, que é a mesma em todo lugar.
     ══════════════════════════════════════════════════════════════════════ */

  var _fichaFontes = { vigencias: null, exec: null, atual: null };
  var _fichaPCF = { estado: 'nao_carregado', porNumero: {} };

  /** Cada página registra o que tem. Valor pode ser array ou função. */
  function fichaRegistrarFontes(o) {
    for (var k in o) if (o.hasOwnProperty(k)) _fichaFontes[k] = o[k];
  }

  function _resolve(v) {
    try { return typeof v === 'function' ? v() : v; } catch (e) { return null; }
  }

  /** Junta as fontes disponíveis num registro só. */
  function fichaDados(numero) {
    var alvo = String(numero || '').trim();
    function achar(lista) {
      lista = _resolve(lista);
      if (!lista || !lista.length) return {};
      for (var i = 0; i < lista.length; i++)
        if (String(lista[i].numero).trim() === alvo) return lista[i];
      return {};
    }
    var vig    = achar(_fichaFontes.vigencias);
    var resumo = achar(_fichaFontes.exec);
    var at     = _resolve(_fichaFontes.atual);
    var exec   = (at && String(at.numero).trim() === alvo) ? at : {};

    /* O que vem depois vence. A execução vence no que ela mede (situação,
       valores movimentados); o cadastro vence no que só ele sabe — por isso
       os campos do setor são recolhidos à parte, abaixo. */
    var m = Object.assign({}, vig, resumo, exec);

    function primeiro() {
      for (var i = 0; i < arguments.length; i++) {
        var v = String(arguments[i] == null ? '' : arguments[i]).trim();
        if (v) return v;
      }
      return '';
    }
    /* Município, dono da emenda e ponto focal NUNCA vêm da coleta de
       execução; buscar em `exec` primeiro só acharia vazio. */
    m.municipio_emendas = primeiro(vig.municipio_emendas, resumo.municipio_emendas);
    m.ponto_focal       = primeiro(vig.ponto_focal, resumo.ponto_focal);
    /* `dono_emenda` é do setor e `autor_emenda` é da CGU — mesmo assunto em
       fontes diferentes. O do setor ganha por estar sempre preenchido. */
    m.dono_emenda = primeiro(vig.dono_emenda, resumo.dono_emenda,
                             vig.autor_emenda, resumo.autor_emenda, exec.autor_emenda);
    m.fiscal = primeiro(exec.fiscal, resumo.fiscal, vig.fiscal);
    m.numero = alvo;
    return m;
  }

  /* Campo vazio aparece como "—" em cinza, NUNCA some. Sumir faria o leitor
     concluir que o instrumento não tem aquele dado, quando o que ele não tem
     é o dado PREENCHIDO. É o caso do ponto focal nos 40 do legado. */
  /* Cláusula suspensiva: as linhas SÓ existem quando há cláusula. Postas
     sempre, os 88 instrumentos sem trava ganhariam duas linhas com "—" na
     ficha — e campo vazio repetido é como se aprende a não ler a ficha.
     Data e motivo andam juntos: a data diz até quando a obra está parada, o
     motivo diz o que precisa ser resolvido para ela andar. */
  function fichaLinhasSuspensiva(c) {
    var quando = String(c.vigencia_suspensiva || '').trim();
    var porque = String(c.clausula_motivo || '').trim();
    if (!quando && !porque) return [];
    var linhas = [];
    if (quando) linhas.push(['Cláusula suspensiva até', quando]);
    if (porque) linhas.push(['Motivo da cláusula', porque, true]);
    return linhas;
  }

  function fichaBloco(titulo, campos) {
    return '<div class="fb-titulo">' + esc(titulo) + '</div><div class="fb-grid">' +
      campos.map(function (p) {
        var v = String(p[1] == null ? '' : p[1]).trim();
        return '<div class="fb-campo' + (p[2] ? ' fb-largo' : '') + (v ? '' : ' vazio') + '">' +
               '<label>' + esc(p[0]) + '</label>' +
               '<span>' + esc(v || '—') + '</span></div>';
      }).join('') + '</div>';
  }

  /* ── PRESTAÇÃO DE CONTAS ──────────────────────────────────────────────
     `painel/pcf` tem regra própria no Firestore: quem não tem o painel de PCF
     na lista de permissões recebe negativa, e IDEPI.dados.pcf() devolve lista
     vazia. Vazio é indistinguível de "ninguém tem PCF" — por isso o estado
     tem TRÊS valores: sem permissão o bloco não aparece; com permissão e sem
     registro, ele diz que não há PCF aberta. Afirmar "não há" para quem
     apenas não pode ler seria dizer o que não se sabe. */
  function fichaCarregarPCF() {
    if (_fichaPCF.estado !== 'nao_carregado') return Promise.resolve(_fichaPCF);
    _fichaPCF.estado = 'carregando';
    if (!IDEPI.dados || !IDEPI.dados.pcf) {
      _fichaPCF.estado = 'indisponivel';
      return Promise.resolve(_fichaPCF);
    }
    return IDEPI.dados.pcf().then(function (d) {
      var lista = (d && d.pcfs) || [];
      lista.forEach(function (p) {
        var n = String(p.numero || p.numero_orig || '').trim();
        if (n) _fichaPCF.porNumero[n] = p;
      });
      _fichaPCF.estado = lista.length ? 'ok' : 'indisponivel';
      return _fichaPCF;
    }).catch(function () {
      _fichaPCF.estado = 'indisponivel';
      return _fichaPCF;
    });
  }

  function fichaBlocoPCF(numero) {
    if (_fichaPCF.estado === 'nao_carregado' || _fichaPCF.estado === 'carregando')
      return '<div class="fb-titulo">Prestação de contas final</div>' +
             '<div class="fb-grid"><div class="fb-campo fb-largo vazio">' +
             '<span>consultando…</span></div></div>';
    if (_fichaPCF.estado === 'indisponivel') return '';

    var p = _fichaPCF.porNumero[String(numero || '').trim()];
    if (!p)
      return fichaBloco('Prestação de contas final', [
        ['Situação', 'não há PCF aberta para este instrumento', true]
      ]);

    /* A etapa mostrada é a do TRANSFEREGOV desde 18/08/2026; a planilha do
       setor ficou como fonte da Observação e do SEI. Dizer a ORIGEM importa:
       "concluída" lida do sistema e "concluída" digitada por alguém não valem
       o mesmo — e quando discordam, mostram-se as duas. */
    var origem = p.fonte_etapa === 'transferegov'
      ? 'Transferegov' + (p.tgov_lido_em ? ' · lido em ' + p.tgov_lido_em : '')
      : 'planilha do setor (ainda sem leitura do Transferegov)';

    var campos = [
      ['Etapa', p.etapa_rotulo],
      ['Origem', origem],
      ['Processo SEI da prestação de contas', p.processo],
      ['Situação', p.situacao_tgov || p.situacao, true]
    ];
    if (p.diverge_da_planilha)
      campos.push(['⚠ A planilha do setor ainda diz',
                   p.etapa_rotulo_planilha || '—', true]);
    campos.push(['Observação', p.observacao, true]);
    return fichaBloco('Prestação de contas final', campos);
  }

  /* ── NÚMERO COM LINK E BOTÃO DE COPIAR (01/10/2026) ──────────────────────
     Pedido do Ruan: o número do instrumento e o SEI clicáveis, indo direto ao
     Transferegov e ao processo no SEI, com um botão de copiar ao lado. Os
     links vêm do painel/links (publicar_links.py): nenhum dos dois se monta
     só com o número. Sem link conhecido, o número fica como texto e o botão
     de copiar continua. */
  var URL_TGOV = 'https://discricionarias.transferegov.sistema.gov.br/voluntarias/' +
                 'ConsultarProposta/ResultadoDaConsultaDeConvenioSelecionarConvenio.do?destino=&idConvenio=';
  var _links = null;   // o documento painel/links, quando já chegou

  function carregarLinks() {
    if (!IDEPI.dados || !IDEPI.dados.links) return Promise.resolve(null);
    return IDEPI.dados.links().then(function (d) { _links = d || { tgov: {}, sei: {} }; return _links; },
                                    function () { return null; });
  }
  function linkTgov(numero) {
    var id = _links && _links.tgov && _links.tgov[String(numero || '').trim()];
    return id ? URL_TGOV + encodeURIComponent(id) : '';
  }
  function linkSei(processo) {
    return (_links && _links.sei && _links.sei[String(processo || '').trim()]) || '';
  }
  function numeroCopiavel(texto, href, titulo) {
    texto = String(texto || '').trim();
    if (!texto) return '<span class="cp-vazio">—</span>';
    var t = esc(texto);
    return '<span class="cp-par">' +
      (href ? '<a class="cp-link" href="' + esc(href) + '" target="_blank" rel="noopener" title="' +
              esc(titulo || '') + '">' + t + '</a>'
            : '<span class="cp-txt">' + t + '</span>') +
      '<button type="button" class="btn-copiar" data-copiar="' + t + '" title="Copiar ' + t +
      '" aria-label="Copiar ' + t + '"><i class="fa-regular fa-copy"></i></button></span>';
  }

  /* O SEI que a tela mostra: o do instrumento e, sem ele, o da PCF
     (01/10/2026, pedido do Ruan). Os 4 sem processo próprio (644411, 648107,
     761370, 908650) são antigos e só têm o da prestação de contas. Devolve a
     ORIGEM junto: são processos diferentes, e a tela marca "PCF" ao lado para
     ninguém tomar um pelo outro. O da PCF só aparece depois de
     IDEPI.ficha.carregarPCF() e só para quem pode ler o painel de PCF. */
  function seiDaTela(c) {
    var s = seiVigenteDe(c);
    if (s) return { sei: s, origem: 'instrumento' };
    var p = _fichaPCF.porNumero[String((c && c.numero) || '').trim()];
    var proc = p && String(p.processo || '').trim();
    return proc ? { sei: proc, origem: 'pcf' } : { sei: '', origem: '' };
  }

  function fichaTopoHtml(c) {
    var s = seiDaTela(c);
    return '<div class="fb-topo" id="fichaTopo" data-num="' + esc(c.numero || '') + '">' +
      '<div class="fb-topo-item"><label>Instrumento</label>' +
        numeroCopiavel(c.numero, linkTgov(c.numero), 'Abrir no Transferegov') + '</div>' +
      '<div class="fb-topo-item"><label>Processo SEI' +
        (s.origem === 'pcf' ? ' <span class="sei-pcf" title="O instrumento não tem processo SEI próprio; este é o da prestação de contas">da PCF</span>' : '') +
        '</label>' + numeroCopiavel(s.sei, linkSei(s.sei), 'Abrir o processo no SEI') + '</div>' +
    '</div>';
  }

  function fichaHtml(c) {
    var seis = seisDe(c);
    var seiHtml = seis.length
      ? '<span class="fb-sei-vig">' + esc(seis[seis.length - 1]) + '</span>' +
        (seis.length > 1
          ? ' <button class="fb-mais" type="button" onclick="IDEPI.alternarSeis()">' +
            '+' + (seis.length - 1) + ' anteriores</button>' +
            '<div class="fb-seis" id="fbSeis" hidden>' +
              seis.slice(0, -1).reverse().map(function (x) {
                return '<button class="fb-sei-item" type="button" data-sei="' +
                       esc(x) + '" title="Clique para copiar">' +
                       esc(x) + '<i class="fa-regular fa-copy"></i></button>';
              }).join('') +
            '</div>'
          : '')
      : '—';

    var cp = contrapartidaDe(c), rp = repasseDe(c);
    var st = calcStatus(c), fase = faseDe(c), conc = concedenteDe(c);
    var oe = orgaoExecutorDe(c);

    var vigencia = c.vigencia_fmt || c.vigencia || '';
    if (vigencia && c.vigencia_origem) vigencia += '  (' + c.vigencia_origem + ')';

    return (
      fichaTopoHtml(c) +
      fichaBloco('Identificação', [
        ['Município', c.municipio_emendas],
        ['Fase', fase ? fase.rotulo : ''],
        ['Objeto', c.objeto, true]
      ]) +
      fichaBloco('Quem responde', [
        ['Fiscal responsável', c.fiscal],
        ['Contato (ponto focal)', c.ponto_focal],
        ['Dono da emenda', c.dono_emenda]
      ]) +
      fichaBloco('Órgãos', [
        ['Órgão executor', oe.sigla ? oe.sigla + '  (' + oe.origemTexto + ')' : ''],
        ['Concedente', conc.sigla ? (conc.sigla + (conc.nome ? ' — ' + conc.nome : '')) : conc.nome],
        ['Mandatária', c.mandataria],
        ['Órgão vinculado', c.orgao_vinculado],
        ['Tipo', c.tipo_instrumento]
      ]) +
      fichaBloco('Prazos', [
        ['Situação de vigência', (IDEPI.NOME_ST[st.st] || st.st) +
          (st.dias !== null ? ' · ' + st.dias + ' dias' : '')],
        ['Vigência final', vigencia],
        ['Situação (Transferegov)', c.situacao_tgov],
        ['Contratação (Transferegov)', c.sit_contrat_tgov],
        ['Limite p/ prestação de contas', c.limite_prestacao]
      ].concat(fichaLinhasSuspensiva(c))) +
      fichaBloco('Valores', [
        /* A CGU ainda não conhece o instrumento (proposta ou pré-instrumento):
           o valor veio da proposta no Transferegov ou, em último caso, da
           Emendas Senador (que dá o valor GLOBAL), e a tela diz qual. */
        ['Repasse previsto', fmtReais(rp.previsto) +
          (rp.previsto && c.dados_origem
            ? '  (' + (c.dados_origem === 'Emendas' ? 'Emendas Senador, valor global' : 'proposta no Transferegov') + ')'
            : '')],
        ['Repasse já liberado', fmtReais(rp.liberado)],
        ['Repasse a receber', fmtReais(rp.falta)],
        ['Contrapartida prevista', cp.previsto ? fmtReais(cp.previsto) : 'não há'],
        ['Contrapartida depositada', cp.previsto ? fmtReais(cp.depositado) : '']
      ]) +
      /* "Processo SEI" aparecia duas vezes na ficha, uma embaixo da outra:
         aqui, que e o processo MAE do instrumento, e no bloco de prestacao de
         contas, que e outro processo (conferido em 20/08/2026 — os numeros
         sao diferentes em todos os 24). Dois rotulos iguais em blocos
         vizinhos fazem o leitor concluir que um deles esta errado. Cada um
         diz agora de QUEM e o processo. */
      '<div class="fb-titulo">Processo</div><div class="fb-grid">' +
        '<div class="fb-campo fb-largo"><label>Processo SEI do instrumento' +
        '</label><span>' + seiHtml + '</span></div>' +
      '</div>' +
      '<div id="fichaPCF" data-num="' + esc(c.numero || '') + '">' +
        fichaBlocoPCF(c.numero) + '</div>'
    );
  }

  /** Abre a ficha do instrumento em janela. `nota` acrescenta um aviso. */
  function fichaAbrir(numero, nota) {
    var c = fichaDados(numero);
    var corpo = fichaHtml(c) + (nota
      ? '<div class="fb-nota"><i class="fa-solid fa-circle-info"></i> ' + nota + '</div>'
      : '');
    abrirModal('Ficha do instrumento ' + (c.numero || ''), corpo);

    /* A PCF chega depois, sem segurar a janela. O recipiente carrega o número
       que o gerou: se a pessoa fechou e abriu OUTRO instrumento antes de a
       leitura voltar, a resposta não lhe pertence e é descartada. Mostrar a
       prestação de contas do convênio errado é o defeito do `?num=` de
       04/08/2026 — ler números achando que são de outro. */
    carregarLinks().then(function () {
      var topo = document.getElementById('fichaTopo');
      if (!topo || topo.getAttribute('data-num') !== String(c.numero || '')) return;
      topo.outerHTML = fichaTopoHtml(c);
    });

    fichaCarregarPCF().then(function () {
      var topo = document.getElementById('fichaTopo');
      if (topo && topo.getAttribute('data-num') === String(c.numero || '')) topo.outerHTML = fichaTopoHtml(c);
      var alvo = document.getElementById('fichaPCF');
      if (!alvo) return;
      if (alvo.getAttribute('data-num') !== String(c.numero || '')) return;
      alvo.innerHTML = fichaBlocoPCF(c.numero);
    });
  }

  function alternarSeis() {
    var b = document.getElementById('fbSeis');
    if (b) b.hidden = !b.hidden;
  }

  /** Botão padrão da ficha, para as listas dos painéis.
      `stopPropagation` porque em várias tabelas a linha inteira é clicável. */
  function botaoFicha(numero) {
    var n = esc(numero);
    return '<button class="btn-ficha-mini" type="button" ' +
           'title="Ficha do instrumento ' + n + '" ' +
           'aria-label="Ficha do instrumento ' + n + '" ' +
           'data-ficha-num="' + n + '"><i class="fa-solid fa-id-card"></i></button>';
  }

  /* Um ouvinte só, para os botões de SEI e os de ficha — presentes e futuros.
     Delegação em vez de onclick inline: as listas são redesenhadas a cada
     filtro, e religar ouvinte a cada render é como se perde evento. */
  document.addEventListener('click', function (ev) {
    var bf = ev.target.closest && ev.target.closest('[data-ficha-num]');
    if (bf) {
      ev.preventDefault();
      ev.stopPropagation();
      fichaAbrir(bf.getAttribute('data-ficha-num'));
      return;
    }
    var bc = ev.target.closest && ev.target.closest('[data-copiar]');
    if (bc) {
      ev.preventDefault();
      ev.stopPropagation();
      copiar(bc.getAttribute('data-copiar'));
      bc.classList.add('copiado');
      setTimeout(function () { bc.classList.remove('copiado'); }, 1400);
      return;
    }
    var b = ev.target.closest && ev.target.closest('.fb-sei-item');
    if (!b) return;
    var txt = b.getAttribute('data-sei') || '';
    navigator.clipboard.writeText(txt).then(function () {
      var antes = b.innerHTML;
      b.innerHTML = txt + ' <i class="fa-solid fa-check"></i>';
      setTimeout(function () { b.innerHTML = antes; }, 1400);
    });
  });

  IDEPI.toggleFullscreen = toggleFullscreen;
  IDEPI.abrirModal = abrirModal;
  IDEPI.alternarSeis = alternarSeis;
  IDEPI.ficha = {
    registrar: fichaRegistrarFontes,
    dados:     fichaDados,
    html:      fichaHtml,
    abrir:     fichaAbrir,
    bloco:     fichaBloco,
    botao:     botaoFicha,
    blocoPCF:  fichaBlocoPCF,
    carregarPCF: fichaCarregarPCF,
  };
  IDEPI.fecharModal = fecharModal;
  IDEPI.ligarBotaoFullscreen = ligarBotaoFullscreen;
  IDEPI.toast = toast;
  IDEPI.copiar = copiar;
  IDEPI.numeroCopiavel = numeroCopiavel;
  IDEPI.carregarLinks = carregarLinks;
  IDEPI.linkTgov = linkTgov;
  IDEPI.linkSei = linkSei;
  IDEPI.seiDaTela = seiDaTela;
  IDEPI.carimboData = carimboData;
  IDEPI.comBotaoOcupado = comBotaoOcupado;

  /* Rótulos e cores de status — usados por mais de uma página */
  IDEPI.NOME_ST = { normal: 'Normal', alerta: 'Alerta', atencao: 'Atenção', critico: 'Crítico', vencido: 'Vencido', finalizado: 'Finalizado', sem_data: 'Sem data' };
  IDEPI.COR_ST = { normal: '#22c55e', alerta: '#3b82f6', atencao: '#eab308', critico: '#f97316', vencido: '#ef4444', finalizado: '#94a3b8', sem_data: '#a78bfa' };

})(window);
