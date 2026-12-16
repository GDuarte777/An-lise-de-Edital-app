import type {
  DossieChecklistCategoria,
  DossieParametroOficial,
  DossiePontoAtencao,
  DossieSecaoParametroItem,
  DossieSecaoPersonalizada,
  DossieSecaoPersonalizadaTipo,
  DossieSecaoTopico,
} from "../types";

/**
 * Sinais de relevância jurídica, financeira e operacional usados na compactação inteligente
 * de editais extensos (Edital + TR + ETP + Minuta de Contrato).
 * Garante que cláusulas específicas (ex.: preço por km, franquia, combustível, IMR, SLA, BDI,
 * multas, reajuste, manutenção, seguro) não sejam descartadas em documentos longos.
 */
export const SINAIS_RELEVANCIA_EDITAL_EXTENDED: RegExp[] = [
  /\bitem\s*n?[ºo°]?\s*\d+/gi,
  /\blote\s*n?[ºo°]?\s*\d+/gi,
  /\bquantidade\b/gi,
  /\bunidade(?:\s+de\s+medida)?\b/gi,
  /\bvalor\s+(?:unit[áa]rio|total|estimado|m[áa]ximo|global|mensal|di[áa]ri[oa])\b/gi,
  /\bplanilha(?:\s+de\s+custos|\s+or[çc]ament[áa]ria)?\b/gi,
  /r\$\s*\d/gi,
  /termo\s+de\s+refer[êe]ncia/gi,
  /\bestudo\s+t[ée]cnico\s+preliminar\b|\betp\b/gi,
  /\bminuta\s+(?:de|do)\s+contrato\b/gi,
  /\banexo\s+[ivx\d]+\b/gi,
  /\bespecifica[çc][õo]es?\s+t[ée]cnicas?\b/gi,
  /\bdescri[çc][ãa]o\s+do\s+objeto\b/gi,
  /\bhabilita[çc][ãa]o\b/gi,
  /\bqualifica[çc][ãa]o\s+(?:t[ée]cnica|econ[ôo]mic)/gi,
  /\batestado\b/gi,
  /\bprazo\s+de\s+(?:entrega|execu[çc][ãa]o|pagamento|substitui[çc][ãa]o|atendimento)\b/gi,
  /\bamostra\b|\bprova\s+de\s+conceito\b|\bpoc\b/gi,
  /\bgarantia\b/gi,
  /\bcarta\s+de\s+solidariedade\b/gi,
  /\buasg\b/gi,
  // Locação de veículos, frota e transporte
  /\b(?:km|quilometragem|quil[ôo]metro(?:s)?\s+rodado|km\s+excedente|km\s+livre)\b/gi,
  /\bfranquia\b/gi,
  /\bdi[áa]ria(?:s)?\b/gi,
  /\bcombust[íi]vel\b|\babastecimento\b/gi,
  /\bmotorista\b|\bcondutor\b/gi,
  /\bseguro\b|\bsinistro\b|\bped[áa]gio\b|\bipva\b|\blicenciamento\b/gi,
  /\bmanuten[çc][ãa]o\s+(?:preventiva|corretiva)?\b|\brevis[ãa]o\b|\brastreamento\b|\btelemetria\b/gi,
  /\bsubstitui[çc][ãa]o\s+(?:do\s+ve[íi]culo|imediata|em\s+caso)\b|\bano\s+de\s+fabrica[çc][ãa]o\b/gi,
  // Serviços contínuos, terceirização, IMR/SLA e engenharia
  /\bimr\b|\binstrumento\s+de\s+medi[çc][ãa]o\b|\bans\b|\bsla\b|\bn[íi]vel\s+de\s+servi[çc]o\b/gi,
  /\bglosa(?:s)?\b|\bdesconto\s+na\s+fatura\b/gi,
  /\bbdi\b|\bencargos\s+sociais\b|\bcct\b|\bconven[çc][ãa]o\s+coletiva\b/gi,
  /\bposto(?:s)?\s+de\s+trabalho\b|\bescala\b|\bjornada\b|\buniforme\b|\binsumo(?:s)?\b/gi,
  /\bsinapi\b|\bsicro\b|\bcronograma\s+f[íi]sico\b|\bmedi[çc][ãa]o\b|\bart\b|\brrt\b|\bacervo\s+t[ée]cnico\b/gi,
  // TI / SaaS / Fornecimento / Governança contratual
  /\buptime\b|\bdisponibilidade\b|\bchamado\b|\bsuporte\b|\blicen[çc]a\b|\blgpd\b|\bimplanta[çc][ãa]o\b/gi,
  /\bvig[êe]ncia\b|\bprorroga[çc][ãa]o\b|\breajuste\b|\brepactua[çc][ãa]o\b|\bipca\b|\bigp-?m\b|\binpc\b/gi,
  /\bmulta(?:s)?\b|\bpenalidade(?:s)?\b|\bsan[çc][õo]es?\b/gi,
  /\bsubcontrata[çc][ãa]o\b|\bcons[óo]rcio\b|\bata\s+de\s+registro\b|\bades[ãa]o\b|\bcarona\b/gi,
  /\bobriga[çc][õo]es\s+da\s+contratada\b|\bobriga[çc][õo]es\s+do\s+contratante\b/gi,
  /\bpagamento\b|\bfaturamento\b|\bcrit[ée]rio\s+de\s+julgamento\b|\bmodo\s+de\s+disputa\b/gi,
  /\bvistoria\b|\bvisita\s+t[ée]cnica\b|\bvalidade\s+m[íi]nima\b|\bpedido\s+m[íi]nimo\b|\banvisa\b|\binmetro\b/gi,
];

function textoLimpo(valor: any): string {
  const t = String(valor ?? "").trim();
  if (!t) return "";
  const baixo = t.toLowerCase();
  if (baixo === "null" || baixo === "undefined" || baixo === "n/a" || baixo === "na") return "";
  return t;
}

function ehPlaceholderGenerico(valor: string): boolean {
  return /^n[ãa]o\s+(especificad|identificad|informad|localizad|consta|h[áa]\b|aplic[áa]vel)/i.test(
    valor.trim()
  );
}

/**
 * Normaliza e valida as seções adaptativas (`secoesPersonalizadas`) geradas pela IA.
 */
export function normalizeSecoesPersonalizadas(raw: any): DossieSecaoPersonalizada[] {
  if (!Array.isArray(raw)) return [];
  const resultado: DossieSecaoPersonalizada[] = [];
  const titulosVistos = new Set<string>();

  for (let idx = 0; idx < raw.length; idx++) {
    const sec = raw[idx];
    if (!sec || typeof sec !== "object") continue;

    const tituloBruto = textoLimpo(sec.titulo);
    if (!tituloBruto || ehPlaceholderGenerico(tituloBruto)) continue;

    // Remove eventual numeração fixa no início para permitir numeração dinâmica editorial
    const tituloSemNumero = tituloBruto.replace(/^\d+[\.\)\-–]\s*/, "").trim();
    const chaveTitulo = tituloSemNumero.toLowerCase().slice(0, 60);
    if (titulosVistos.has(chaveTitulo)) continue;

    const subtitulo = textoLimpo(sec.subtitulo) || undefined;
    const referenciaClausulas = textoLimpo(sec.referenciaClausulas || sec.referencia) || undefined;

    const tipoBruto = String(sec.tipo || "").toLowerCase().trim();
    let tipo: DossieSecaoPersonalizadaTipo = "tabela_parametros";
    if (tipoBruto === "tabela_comparativa" || (Array.isArray(sec.colunas) && Array.isArray(sec.linhas))) {
      tipo = "tabela_comparativa";
    } else if (tipoBruto === "lista_regras" || (Array.isArray(sec.topicos) && sec.topicos.length > 0)) {
      tipo = "lista_regras";
    } else if (Array.isArray(sec.itens) && sec.itens.length > 0) {
      tipo = "tabela_parametros";
    }

    const id = textoLimpo(sec.id) || `sec-adaptativa-${idx + 1}`;

    if (tipo === "tabela_parametros") {
      const itensBrutos = Array.isArray(sec.itens) ? sec.itens : [];
      const itens: DossieSecaoParametroItem[] = itensBrutos
        .filter((it: any) => it && typeof it === "object")
        .map((it: any) => ({
          rotulo: textoLimpo(it.rotulo || it.parametro || it.campo || it.nome),
          valor: textoLimpo(it.valor || it.regra || it.descricao || it.detalhe),
          referencia: textoLimpo(it.referencia || it.clausula || it.item) || undefined,
        }))
        .filter((it: DossieSecaoParametroItem) => Boolean(it.rotulo) && Boolean(it.valor));

      if (itens.length === 0) continue;
      titulosVistos.add(chaveTitulo);
      resultado.push({
        id,
        titulo: tituloSemNumero,
        subtitulo,
        tipo,
        referenciaClausulas,
        itens,
      });
    } else if (tipo === "tabela_comparativa") {
      const colunas = (Array.isArray(sec.colunas) ? sec.colunas : [])
        .map((c: any) => textoLimpo(c))
        .filter(Boolean);
      const linhas = (Array.isArray(sec.linhas) ? sec.linhas : [])
        .filter((l: any) => Array.isArray(l))
        .map((l: any[]) => l.map((cell) => textoLimpo(cell) || "—"))
        .filter((l: string[]) => l.some((c) => c !== "—"));

      if (colunas.length < 2 || linhas.length === 0) continue;
      const linhasNormalizadas = linhas.map((l) => {
        if (l.length === colunas.length) return l;
        if (l.length > colunas.length) return l.slice(0, colunas.length);
        return [...l, ...Array(colunas.length - l.length).fill("—")];
      });

      titulosVistos.add(chaveTitulo);
      resultado.push({
        id,
        titulo: tituloSemNumero,
        subtitulo,
        tipo,
        referenciaClausulas,
        colunas,
        linhas: linhasNormalizadas,
      });
    } else {
      const topicosBrutos = Array.isArray(sec.topicos) ? sec.topicos : [];
      const topicos: DossieSecaoTopico[] = topicosBrutos
        .filter((tp: any) => tp && typeof tp === "object")
        .map((tp: any) => ({
          titulo: textoLimpo(tp.titulo || tp.rotulo || tp.regra),
          detalhe: textoLimpo(tp.detalhe || tp.descricao || tp.valor),
          referencia: textoLimpo(tp.referencia || tp.clausula || tp.item) || undefined,
        }))
        .filter((tp: DossieSecaoTopico) => Boolean(tp.titulo) && Boolean(tp.detalhe));

      if (topicos.length === 0) continue;
      titulosVistos.add(chaveTitulo);
      resultado.push({
        id,
        titulo: tituloSemNumero,
        subtitulo,
        tipo,
        referenciaClausulas,
        topicos,
      });
    }
  }

  return resultado;
}

/**
 * PASSADA 1: Prompt estrutural completo (identificação, planilha integral de itens, habilitação,
 * natureza do objeto e panorama financeiro/logístico).
 */
export function buildEditalAnalysisPromptV2(textInput: string, selectedItems?: any[]): string {
  const focusStr =
    Array.isArray(selectedItems) && selectedItems.length > 0
      ? `\nFOCO NOS ITENS SELECIONADOS:\n${selectedItems
          .map((it) => `- Item ${it.numero}: ${it.descricao} (Qtd: ${it.quantidade} ${it.unidade || ""})`)
          .join("\n")}\n`
      : "";

  return `Você é um Analista Sênior e Auditor Forense de Licitações Públicas (Lei Federal nº 14.133/2021).
Analise em profundidade o Edital, Termo de Referência (TR), ETP e Minuta de Contrato anexados e retorne EXCLUSIVAMENTE um objeto JSON válido com a estrutura completa abaixo (sem markdown \`\`\` fora do JSON).

REGRAS CRÍTICAS DE EXCELÊNCIA E FIDELIDADE:
1. FIDELIDADE ABSOLUTA AO DOCUMENTO: Extraia exclusivamente fatos reais do edital e seus anexos. Nunca invente valores, prazos ou exigências. Onde uma informação realmente não constar no documento, escreva "Não especificado no edital".
2. NATUREZA DO OBJETO ("dossieExecutivo.naturezaObjeto"): Classifique com precisão o tipo real de contratação (ex.: "Locação de Veículos com Franquia de KM", "Prestação de Serviços Contínuos com Dedicação Exclusiva", "Obra/Reforma de Engenharia", "Licenciamento de Software SaaS", "Fornecimento de Bens via SRP").
3. ITENS E LOTES ("itensEdital"): Liste TODOS os itens/lotes do edital com numero, descricao técnica fiel, quantidade (número), unidade EXATA (ex.: KM, Diária, Mês, Hora, Posto, Unid, Par, Kg) e valorEstimado (valor unitário máximo em R$).
4. VALORES: Em "viabilidadeFinanceira.valorEstimado", informe o valor global total estimado da licitação (ou informe explicitamente se for Orçamento Sigiloso).
5. CITAÇÃO DE CLÁUSULAS: Sempre que possível, cite a cláusula/item de origem no campo "referencia" ou entre parênteses (ex.: "Item 5.2 do TR", "Cláusula 8.1 da Minuta").
6. DADOS OFICIAIS COMPLETOS ("dossieExecutivo.dadosOficiais"): NÃO se limite a 5 linhas rasas. Extraia todos os parâmetros oficiais existentes: Órgão/Plataforma, Modalidade/Critério de Julgamento/Modo de Disputa, Cronograma Completo (Abertura, Impugnação, Esclarecimentos), Valor Global e Critério de Aceitabilidade, Vigência e Prorrogação, Reajuste/Repactuação (índice), Prazo e Local de Entrega/Execução, Condições de Pagamento e Medição, Garantia Contratual/Execução, Consórcio/Subcontratação, SRP/Adesão (se aplicável).
7. ANÁLISE ADAPTATIVA INICIAL ("dossieExecutivo.secoesPersonalizadas"): Crie seções dinâmicas que capturem as regras ESPECÍFICAS deste objeto (ex.: se for locação de veículos, traga valor por km rodado, franquia mensal, km excedente, combustível, motorista, seguro, manutenção, substituição, idade máxima dos veículos; se for serviço contínuo, traga postos, escalas, insumos, CCT, IMR/glosas; se for obra, traga BDI, SINAPI, medição, RT; se for TI, traga SLA, uptime, suporte, implantação; se for fornecimento, traga validade mínima, laudos/ANVISA/INMETRO, pedido mínimo, amostras).
8. DOCUMENTOS EXIGIDOS ("documentosExigidos"): Liste TODOS os documentos, certidões, declarações, registros em conselhos e atestados exigidos para habilitação, incluindo percentuais mínimos de atestado e índices contábeis quando existirem.
${focusStr}
ESTRUTURA JSON OBRIGATÓRIA:
{
  "pontosPositivos": ["..."],
  "pontosAlerta": ["..."],
  "prazoEntrega": "...",
  "prazoPagamento": "...",
  "descricaoProduto": "...",
  "documentosExigidos": ["..."],
  "itensEdital": [
    { "numero": 1, "descricao": "...", "quantidade": 1, "unidade": "Unid", "valorEstimado": "R$ 0,00" }
  ],
  "identificacaoCertame": {
    "orgaoComprador": "...",
    "modalidade": "...",
    "identificacaoNumerica": "...",
    "codigoUASG": "",
    "numeroEdital": "",
    "dataHoraSessao": "...",
    "idContratacaoPNCP": "",
    "linkPNCP": ""
  },
  "especificacoesTecnicas": {
    "exigenciasFisicas": ["..."],
    "pegadinhasOcultas": ["..."]
  },
  "burocraciaBarreiras": {
    "exigeAmostra": "...",
    "exigeCartaSolidariedade": "...",
    "exigenciaGarantia": "...",
    "consorcioSubcontratacao": "..."
  },
  "logisticaCronograma": {
    "prazoEntregaReal": "...",
    "classificacaoPrazo": "Confortável | Aceitável | Crítico",
    "enderecoEntrega": "...",
    "prazoGarantia": "..."
  },
  "viabilidadeFinanceira": {
    "valorEstimado": "...",
    "distorcoesPreco": "...",
    "prazoPagamento": "..."
  },
  "parecerFinal": {
    "veredito": "...",
    "grauRisco": "Baixo | Médio | Alto",
    "estrategiaLances": "..."
  },
  "dossieExecutivo": {
    "kicker": "INTELIGÊNCIA LICITATÓRIA • LEI Nº 14.133/2021",
    "titulo": "Dossiê Executivo: ...",
    "subtituloOrgao": "Órgão: ... • Processo: ... • Objeto: ...",
    "naturezaObjeto": "Classificação específica do objeto (ex: Locação de Veículos com Franquia de KM)",
    "sinteseTitulo": "SÍNTESE ESTRATÉGICA DA OPORTUNIDADE",
    "sinteseTexto": "Síntese rica com **destaques em negrito** cobrindo objeto, modelo de remuneração/medição, valor global, vigência, prazos e principais pontos decisórios.",
    "secao1Titulo": "1. Dados Oficiais, Governança Contratual, Valores e Prazos",
    "colunaRegraTitulo": "Regra Oficial do Edital e Termo de Referência",
    "dadosOficiais": [
      { "parametro": "Órgão Demandante e Plataforma", "regra": "...", "referencia": "Preâmbulo / Item X" }
    ],
    "secao2Titulo": "2. Planilha de Itens, Quantitativos e Valores Máximos",
    "especificacaoComum": "...",
    "secoesPersonalizadas": [
      {
        "id": "sec-modelo-operacional",
        "titulo": "Título específico adaptado ao edital (ex: Remuneração por KM, Franquia e Regras da Frota)",
        "subtitulo": "Contexto resumido do que esta seção regulamenta",
        "tipo": "tabela_parametros",
        "referenciaClausulas": "Itens X a Y do TR",
        "itens": [
          { "rotulo": "Parâmetro específico", "valor": "Valor/Regra completa com **destaques**", "referencia": "Item X.Y do TR" }
        ]
      }
    ],
    "secao3Titulo": "Pontos de Atenção (\"Pegadinhas\") e Riscos Críticos do Edital",
    "pontosAtencao": [
      { "prefixo": "PONTO DE ATENÇÃO 1", "titulo": "...", "descricao": "...", "referencia": "Item X.Y" }
    ],
    "secao4Titulo": "Checklist Completo de Habilitação e Proposta",
    "checklistCategorizado": [
      { "categoria": "Proposta Comercial e Planilhas", "descricao": "...", "referencia": "Item X" },
      { "categoria": "Habilitação Jurídica, Fiscal e Trabalhista", "descricao": "...", "referencia": "Item Y" },
      { "categoria": "Qualificação Econômico-Financeira", "descricao": "...", "referencia": "Item Z" },
      { "categoria": "Qualificação Técnica e Operacional", "descricao": "...", "referencia": "Item W" }
    ],
    "rodapeTexto": "Dossiê Executivo • Análise Forense Oficial"
  },
  "reportMarkdown": "### Veredito da Análise\\n..."
}
${textInput ? `\nCONTEÚDO / TEXTO DO EDITAL:\n${textInput}` : ""}`;
}

/**
 * PASSADA 2: Auditoria Forense Adaptativa — lê profundamente TR, ETP e Minuta de Contrato
 * focando 100% do orçamento de saída nos detalhes específicos que o edital regula (sem repetir a planilha de itens).
 */
export function buildDossieForensicAuditPrompt(
  textInput: string,
  baseAnalysis: any,
  selectedItems?: any[]
): string {
  const ic = baseAnalysis?.identificacaoCertame || {};
  const natureza = baseAnalysis?.dossieExecutivo?.naturezaObjeto || baseAnalysis?.descricaoProduto || "Contratação Pública";
  const itensCount = Array.isArray(baseAnalysis?.itensEdital) ? baseAnalysis.itensEdital.length : 0;
  const amostraItens = (Array.isArray(baseAnalysis?.itensEdital) ? baseAnalysis.itensEdital : [])
    .slice(0, 8)
    .map((it: any) => `- Item ${it.numero}: ${String(it.descricao || "").slice(0, 140)} (${it.quantidade} ${it.unidade || "un"} | Unit: ${it.valorEstimado || "—"})`)
    .join("\n");

  const focusStr =
    Array.isArray(selectedItems) && selectedItems.length > 0
      ? `\nITENS EM FOCO PRIORITÁRIO:\n${selectedItems
          .map((it) => `- Item ${it.numero}: ${it.descricao} (${it.quantidade} ${it.unidade || ""})`)
          .join("\n")}\n`
      : "";

  return `Você é um Auditor Forense Sênior de Licitações Públicas (Lei nº 14.133/2021) especialista em orçamentação, gestão de contratos e identificação de custos ocultos.

CONTEXTO JÁ EXTRAÍDO NA ETAPA 1 (NÃO repita a planilha de itens):
- Órgão: ${ic.orgaoComprador || "Não informado"}
- Certame: ${ic.modalidade || ""} ${ic.identificacaoNumerica || ""}
- Objeto / Natureza Preliminar: ${natureza}
- Valor Global Estimado: ${baseAnalysis?.viabilidadeFinanceira?.valorEstimado || "Não informado"}
- Total de Itens Mapeados: ${itensCount}
${amostraItens ? `- Amostra de Itens:\n${amostraItens}` : ""}
${focusStr}

SUA MISSÃO EXCLUSIVA NESTA ETAPA 2 (AUDITORIA FORENSE ADAPTATIVA):
Esqueça respostas genéricas ou rasas! Faça uma leitura forense minuciosa de TODO o texto e anexos (Edital, Termo de Referência, ETP, Minuta de Contrato e Planilhas) e extraia TUDO o que um diretor comercial e um orçamentista precisam saber especificamente sobre ESTA contratação.

INSTRUÇÕES DE ADAPTAÇÃO POR NATUREZA DO OBJETO (USE COMO REFERÊNCIA DE PROFUNDIDADE — ADAPTE AO QUE EXISTIR NO EDITAL):
- Se envolver LOCAÇÃO DE VEÍCULOS / TRANSPORTE / FROTA: extraia exatamente quanto o órgão paga por KM rodado, se há franquia mensal de km, tarifa de km excedente, valor de diária/mensalidade, quem paga combustível (e se há gestão/cartão), com ou sem motorista (jornada, horas extras, pernoite, diárias), ano-modelo/idade máxima dos veículos, manutenção preventiva/corretiva, seguro total/terceiros e franquia, prazo em horas para substituição em caso de pane/sinistro, exigência de rastreador/telemetria, pedágios/multas/IPVA/licenciamento, local de entrega/retirada.
- Se envolver SERVIÇOS CONTÍNUOS / TERCEIRIZAÇÃO / LIMPEZA / VIGILÂNCIA / APOIO: extraia postos, escalas e jornadas (12x36, 44h), sindicato/CCT de referência, insumos/materiais/equipamentos por conta da contratada, uniformes/EPIs, BDI e encargos, conta vinculada ou pagamento pelo fato gerador, Instrumento de Medição de Resultados (IMR/ANS) e tabela exata de faixas de glosa, regras de repactuação.
- Se envolver OBRAS / REFORMAS / ENGENHARIA / MANUTENÇÃO PREDIAL: extraia regime de execução, tabelas de referência (SINAPI/SICRO/ORSE), BDI máximo/diferenciado, critérios de medição, cronograma físico-financeiro, exigências de ART/RRT/CAT/acervo técnico e profissional responsável, visita/vistoria técnica, garantia quinquenal e seguro risco de engenharia.
- Se envolver TI / SOFTWARE / SAAS / LOCAÇÃO DE EQUIPAMENTOS: extraia métrica de licenciamento (usuário, instância, módulo, ponto), níveis de SLA e tempos de resposta/solução por severidade, uptime mínimo, prazos de implantação/migração/treinamento, requisitos de nuvem/segurança/LGPD, Prova de Conceito (PoC), suporte técnico e propriedade intelectual.
- Se envolver FORNECIMENTO DE BENS / SAÚDE / ALIMENTAÇÃO / SRP: extraia validade mínima exigida na entrega (ex.: 75% da vida útil ou X meses), registros/certificações (ANVISA, INMETRO, C.A., MAPA, laudos), regras de pedido mínimo ou entregas fracionadas/parceladas, vigência da Ata de Registro de Preços, permissão e limites de adesão ("carona"), amostras/catálogos e prazos de reposição de itens defeituosos.
- PARA QUALQUER OUTRO SERVIÇO OU OBJETO: descubra e detalhe TODA métrica de precificação/remuneração (por hora, m², refeição, exame, evento, passagem/taxa de agenciamento, tonelada, km, ponto, etc.), quem arca com cada insumo/despesa acessória, critérios de medição/faturamento, níveis de qualidade/IMR, reajuste, garantias, penalidades/multas percentuais e obrigações críticas da Contratada.

REGRAS RÍGIDAS:
1. ZERO ALUCINAÇÃO: Extraia APENAS regras, valores, números e prazos presentes nos documentos. Cite SEMPRE a cláusula/item exato em "referencia" (ex.: "Item 6.3 do TR", "Cláusula 9.2 da Minuta").
2. DETECÇÃO DE LACUNAS CRÍTICAS: Se uma regra financeira/operacional essencial para o tipo de objeto estiver OMISSA ou AMBÍGUA no edital (ex.: edital de locação de veículos que não informa quem paga o combustível ou o valor do km excedente), NÃO invente — registre isso em "pontosAtencaoForenses" recomendando expressamente um Pedido de Esclarecimento!
3. CRIE DE 2 A 6 SEÇÕES PERSONALIZADAS ("secoesPersonalizadas") ESCOLHENDO O MELHOR FORMATO PARA CADA TEMA:
   - "tabela_parametros": ideal para parâmetros operacionais e financeiros específicos (rotulo + valor detalhado com **negritos** + referencia).
   - "tabela_comparativa": ideal para matrizes multi-coluna encontradas no edital (ex.: Tabela de Faixas de IMR/Glosas, Perfis de Veículos x Franquia x KM, Níveis de Severidade SLA, Escala de Multas/Penalidades).
   - "lista_regras": ideal para obrigações específicas da Contratada, rotinas de execução, regras de substituição/manutenção ou condições especiais de faturamento/reajuste.
4. NÃO use títulos genéricos vazios: cada seção deve ter um título claro e específico ao conteúdo real (ex.: "Remuneração por Quilometragem, Franquia e Combustível", "Obrigações de Frota, Seguro, Manutenção e Substituição", "Instrumento de Medição de Resultados (IMR), Glosas e Penalidades").
5. Retorne EXCLUSIVAMENTE um objeto JSON válido (sem markdown \`\`\` fora do JSON).

ESTRUTURA JSON OBRIGATÓRIA DA AUDITORIA FORENSE:
{
  "naturezaObjeto": "Descrição precisa e específica da natureza desta contratação",
  "sinteseTextoAprofundada": "Síntese executiva completa (1 parágrafo rico com **negritos** destacando objeto, modelo exato de cobrança/medição, principais valores/taxas específicas, prazos, vigência e pontos decisórios de precificação).",
  "dadosOficiaisExtras": [
    {
      "parametro": "Ex: Vigência, Prorrogação e Reajuste",
      "regra": "Texto completo com valores, prazos e índices reais em **negrito**.",
      "referencia": "Cláusula X da Minuta / Item Y do TR"
    }
  ],
  "secoesPersonalizadas": [
    {
      "id": "sec-remuneracao-operacao",
      "titulo": "Título específico adaptado ao que o edital regulamenta",
      "subtitulo": "Resumo objetivo de 1 linha sobre o escopo desta seção",
      "tipo": "tabela_parametros",
      "referenciaClausulas": "Itens X a Y do TR",
      "itens": [
        {
          "rotulo": "Ex: Valor Pago por KM Rodado",
          "valor": "Ex: **R$ 2,85/km** rodado (ou regra exata encontrada no documento)",
          "referencia": "Item 5.2 do TR"
        }
      ]
    },
    {
      "id": "sec-matriz-sla-penalidades",
      "titulo": "Título de matriz/tabela comparativa (se o edital trouxer faixas, categorias ou tabela de IMR/multas)",
      "subtitulo": "Contexto da tabela",
      "tipo": "tabela_comparativa",
      "referenciaClausulas": "Anexo III / Cláusula 12",
      "colunas": ["Coluna 1", "Coluna 2", "Coluna 3"],
      "linhas": [
        ["Dado A", "Dado B", "Dado C"]
      ]
    },
    {
      "id": "sec-obrigacoes-regras",
      "titulo": "Título de lista estruturada de obrigações/condições específicas",
      "subtitulo": "Regras operacionais de execução e responsabilidades",
      "tipo": "lista_regras",
      "referenciaClausulas": "Cláusula 8ª da Minuta",
      "topicos": [
        {
          "titulo": "Ex: Prazo de Substituição em Pane ou Sinistro",
          "detalhe": "Detalhamento completo da exigência e consequências com **negritos**.",
          "referencia": "Item 7.4.2 do TR"
        }
      ]
    }
  ],
  "pontosAtencaoForenses": [
    {
      "prefixo": "PONTO DE ATENÇÃO 1",
      "titulo": "Título direto do risco/pegadinha/custo oculto ou omissão para esclarecimento",
      "descricao": "Explicação prática de impacto financeiro/operacional ou risco de desclassificação com **negritos**.",
      "referencia": "Item X.Y do TR"
    }
  ],
  "checklistForense": [
    {
      "categoria": "Ex: Qualificação Técnica Específica (Item 11.4)",
      "descricao": "Exigências exatas de atestados (percentuais/quantitativos mínimos), registros em conselhos, licenças, declarações ou vistorias.",
      "referencia": "Itens 11.4 a 11.7 do Edital"
    }
  ]
}
${textInput ? `\nCONTEÚDO / TEXTO DO EDITAL E ANEXOS:\n${textInput}` : ""}`;
}

/**
 * Mescla o resultado da Passada 2 (Auditoria Forense Adaptativa) sobre a análise base da Passada 1,
 * preservando todos os itens, dados PNCP e identificação sem duplicar informações.
 */
export function mergeForensicAuditIntoAnalysis(baseAnalysis: any, forensicRaw: any): any {
  if (!baseAnalysis || typeof baseAnalysis !== "object") return baseAnalysis;
  if (!forensicRaw || typeof forensicRaw !== "object") return baseAnalysis;

  const merged = { ...baseAnalysis };
  const dossieBase =
    merged.dossieExecutivo && typeof merged.dossieExecutivo === "object"
      ? { ...merged.dossieExecutivo }
      : {};

  // 1. Natureza do Objeto
  const naturezaForense = textoLimpo(forensicRaw.naturezaObjeto);
  if (naturezaForense && !ehPlaceholderGenerico(naturezaForense)) {
    dossieBase.naturezaObjeto = naturezaForense;
  }

  // 2. Síntese aprofundada (se mais rica/substancial)
  const sinteseForense = textoLimpo(forensicRaw.sinteseTextoAprofundada || forensicRaw.sinteseTexto);
  if (sinteseForense && sinteseForense.length >= 80 && !ehPlaceholderGenerico(sinteseForense)) {
    dossieBase.sinteseTexto = sinteseForense;
  }

  // 3. Seções Personalizadas Adaptativas (prioriza Passada 2, complementa com Passada 1 sem duplicar)
  const secoesPass2 = normalizeSecoesPersonalizadas(forensicRaw.secoesPersonalizadas);
  const secoesPass1 = normalizeSecoesPersonalizadas(dossieBase.secoesPersonalizadas);
  if (secoesPass2.length > 0) {
    const titulosPass2 = new Set(secoesPass2.map((s) => s.titulo.toLowerCase().slice(0, 45)));
    const extrasPass1 = secoesPass1.filter((s) => !titulosPass2.has(s.titulo.toLowerCase().slice(0, 45)));
    dossieBase.secoesPersonalizadas = [...secoesPass2, ...extrasPass1];
  } else if (secoesPass1.length > 0) {
    dossieBase.secoesPersonalizadas = secoesPass1;
  }

  // 4. Dados Oficiais Extras (mescla sem duplicar por parâmetro aproximado)
  const dadosAtuais: DossieParametroOficial[] = Array.isArray(dossieBase.dadosOficiais)
    ? dossieBase.dadosOficiais.filter((d: any) => d && d.parametro && d.regra)
    : [];
  const dadosExtrasBrutos = Array.isArray(forensicRaw.dadosOficiaisExtras)
    ? forensicRaw.dadosOficiaisExtras
    : [];
  const chavesDados = new Set(
    dadosAtuais.map((d) =>
      String(d.parametro || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .slice(0, 26)
    )
  );
  for (const item of dadosExtrasBrutos) {
    if (!item || typeof item !== "object") continue;
    const parametro = textoLimpo(item.parametro);
    const regra = textoLimpo(item.regra);
    const referencia = textoLimpo(item.referencia || item.clausula) || undefined;
    if (!parametro || !regra || ehPlaceholderGenerico(regra)) continue;
    const chave = parametro
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .slice(0, 26);
    if (!chavesDados.has(chave)) {
      chavesDados.add(chave);
      dadosAtuais.push({ parametro, regra, ...(referencia ? { referencia } : {}) });
    }
  }
  if (dadosAtuais.length > 0) {
    dossieBase.dadosOficiais = dadosAtuais;
  }

  // 5. Pontos de Atenção Forenses (enriquece sem duplicar)
  const pontosAtuais: DossiePontoAtencao[] = Array.isArray(dossieBase.pontosAtencao)
    ? [...dossieBase.pontosAtencao]
    : [];
  const pontosForenses = Array.isArray(forensicRaw.pontosAtencaoForenses)
    ? forensicRaw.pontosAtencaoForenses
    : [];

  const normalizarChavePonto = (titulo: string, desc: string) =>
    `${titulo} ${desc}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 40);

  const chavesPontos = new Set(
    pontosAtuais.map((p) => normalizarChavePonto(p.titulo || "", p.descricao || ""))
  );
  const novosPontos: DossiePontoAtencao[] = [];
  for (const pf of pontosForenses) {
    if (!pf || typeof pf !== "object") continue;
    const titulo = textoLimpo(pf.titulo);
    const descricao = textoLimpo(pf.descricao);
    const referencia = textoLimpo(pf.referencia || pf.clausula) || undefined;
    if (!titulo || !descricao || ehPlaceholderGenerico(descricao)) continue;
    const chave = normalizarChavePonto(titulo, descricao);
    if (!chavesPontos.has(chave)) {
      chavesPontos.add(chave);
      novosPontos.push({
        prefixo: textoLimpo(pf.prefixo) || `PONTO DE ATENÇÃO ${pontosAtuais.length + novosPontos.length + 1}`,
        titulo,
        descricao,
        ...(referencia ? { referencia } : {}),
      });
    }
  }
  // Coloca os pontos forenses mais ricos primeiro e renumera prefixos
  const pontosCombinados = [...novosPontos, ...pontosAtuais].slice(0, 12).map((p, idx) => ({
    ...p,
    prefixo: `PONTO DE ATENÇÃO ${idx + 1}`,
  }));
  if (pontosCombinados.length > 0) {
    dossieBase.pontosAtencao = pontosCombinados;
    // Também enriquece pontosAlerta top-level (usado na aba Checklist & Alertas Rápidos)
    const alertasExistentes: string[] = Array.isArray(merged.pontosAlerta) ? [...merged.pontosAlerta] : [];
    const chavesAlertas = new Set(alertasExistentes.map((a) => a.toLowerCase().slice(0, 35)));
    for (const np of novosPontos) {
      const linha = `${np.titulo}${np.referencia ? ` (${np.referencia})` : ""}: ${np.descricao.replace(/\*\*/g, "")}`;
      if (!chavesAlertas.has(linha.toLowerCase().slice(0, 35))) {
        chavesAlertas.add(linha.toLowerCase().slice(0, 35));
        alertasExistentes.push(linha);
      }
    }
    merged.pontosAlerta = alertasExistentes;
  }

  // 6. Checklist Forense (substitui ou complementa categorias com detalhes mais precisos)
  const checklistForenseBruto = Array.isArray(forensicRaw.checklistForense)
    ? forensicRaw.checklistForense
    : [];
  const checklistForenseValido: DossieChecklistCategoria[] = checklistForenseBruto
    .filter((c: any) => c && typeof c === "object")
    .map((c: any) => ({
      categoria: textoLimpo(c.categoria),
      descricao: textoLimpo(c.descricao),
      referencia: textoLimpo(c.referencia || c.clausula) || undefined,
    }))
    .filter((c: DossieChecklistCategoria) => Boolean(c.categoria) && Boolean(c.descricao) && !ehPlaceholderGenerico(c.descricao));

  if (checklistForenseValido.length >= 2) {
    dossieBase.checklistCategorizado = checklistForenseValido;
  } else if (checklistForenseValido.length === 1) {
    const atual: DossieChecklistCategoria[] = Array.isArray(dossieBase.checklistCategorizado)
      ? [...dossieBase.checklistCategorizado]
      : [];
    dossieBase.checklistCategorizado = [...atual, ...checklistForenseValido];
  }

  dossieBase.auditoriaAprofundada = true;
  merged.dossieExecutivo = dossieBase;
  return merged;
}
