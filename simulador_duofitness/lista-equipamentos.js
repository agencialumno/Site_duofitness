// lista-equipamentos.js
// Monta o slide "COMBO X" (lista de equipamentos) da proposta com miniaturas ao lado de cada item.
// Usado por script.js (gerarZip). Divide em 2+ slides quando a lista não cabe em um.
(function () {
  const MINI_DIR = 'assets/miniatura_pptx/'; // PNGs leves (260px), nome = placeholder em minúsculas

  // Layout do card branco (medidas em EMU, slide 18288000 x 10287000)
  const CFG = {
    colunas: 3,
    linhasPorColuna: 8,
    x0: 2100000,       // início da 1ª coluna
    largCol: 4870000,  // largura de cada coluna
    y0: 3950000,       // topo da 1ª linha
    areaAltura: 4500000, // altura disponível para as linhas dentro do card
    altLinhaMax: 780000, // altura máxima de cada linha (listas curtas)
    gap: 150000,       // espaço entre miniatura e texto
    fonte: 1800,       // 18pt
  };

  const cacheMini = {};
  const MINI_ALIAS = { a25: 'anilha', a5: 'anilha', a20: 'anilha' };

  function dimensoesPng(u8) {
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    return { w: v.getUint32(16), h: v.getUint32(20) };
  }

  async function baixarMini(ph) {
    const phLower = ph.toLowerCase();
    const chave = MINI_ALIAS[phLower] || phLower;
    if (chave in cacheMini) return cacheMini[chave];
    let r = null;
    try {
      const resp = await fetch(MINI_DIR + chave + '.png');
      if (resp.ok) {
        const dados = new Uint8Array(await resp.arrayBuffer());
        r = { dados, ...dimensoesPng(dados), nome: `mini_${chave}.png` };
      }
    } catch (e) { /* sem miniatura: o item sai só com texto */ }
    cacheMini[chave] = r;
    return r;
  }

  function esc(t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function run(txt, fonte) {
    const f = '<a:latin typeface="Open Sans Bold" pitchFamily="2" charset="0"/>' +
              '<a:ea typeface="Open Sans Bold" pitchFamily="2" charset="0"/>' +
              '<a:cs typeface="Open Sans Bold" pitchFamily="2" charset="0"/>';
    return `<a:r><a:rPr lang="pt-BR" sz="${fonte}" b="1" dirty="0"><a:solidFill><a:srgbClr val="000000"/></a:solidFill>${f}</a:rPr><a:t>${esc(txt)}</a:t></a:r>`;
  }

  // Itens da lista: tudo do combo com qtd > 0 + extras (com o ph do ELITE para achar a miniatura)
  function itensDaLista(catCombo, extras, catalogoElite) {
    const itens = [];
    catCombo.categorias.forEach(cat => cat.itens.forEach(it => {
      if (it.ph && it.qtd > 0) itens.push({ ph: it.ph, nome: it.curto, qtd: it.qtd });
    }));
    (extras || []).forEach(ex => {
      let ph = null;
      if (catalogoElite) {
        catalogoElite.categorias.forEach(cat => cat.itens.forEach(it => {
          if (!ph && it.curto === ex.curto && it.ph) ph = it.ph;
        }));
      }
      itens.push({ ph, nome: ex.curto, qtd: ex.qtd });
    });
    return itens;
  }

  // Remove do slide os <p:sp> com placeholders [XXX] (as antigas caixas de texto da lista)
  function removerCaixasDeLista(xml) {
    return xml.replace(/<p:sp>.*?<\/p:sp>/gs, sp => (/\[[A-Z0-9_]+\]/.test(sp) ? '' : sp));
  }

  function proximoNumeroSlide(zip) {
    const nums = Object.keys(zip.files)
      .map(f => f.match(/^ppt\/slides\/slide(\d+)\.xml$/)).filter(Boolean).map(m => parseInt(m[1]));
    return Math.max(...nums) + 1;
  }
  const proximoRid = rels => Math.max(0, ...[...rels.matchAll(/Id="rId(\d+)"/g)].map(m => parseInt(m[1]))) + 1;
  const proximoSldId = pres => Math.max(0, ...[...pres.matchAll(/<p:sldId id="(\d+)"/g)].map(m => parseInt(m[1]))) + 1;

  // Duplica um slide do próprio zip e o coloca logo depois de um rId de referência
  async function duplicarSlide(zip, slideNum, xmlBase, relsBase, aposRid) {
    const novoNum = proximoNumeroSlide(zip);
    zip.file(`ppt/slides/slide${novoNum}.xml`, xmlBase);
    zip.file(`ppt/slides/_rels/slide${novoNum}.xml.rels`, relsBase);

    let presRels = await zip.file('ppt/_rels/presentation.xml.rels').async('string');
    const novoRid = 'rId' + proximoRid(presRels);
    presRels = presRels.replace('</Relationships>',
      `<Relationship Id="${novoRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${novoNum}.xml"/></Relationships>`);
    zip.file('ppt/_rels/presentation.xml.rels', presRels);

    let ct = await zip.file('[Content_Types].xml').async('string');
    ct = ct.replace('</Types>',
      `<Override PartName="/ppt/slides/slide${novoNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`);
    zip.file('[Content_Types].xml', ct);

    let pres = await zip.file('ppt/presentation.xml').async('string');
    const entrada = `<p:sldId id="${proximoSldId(pres)}" r:id="${novoRid}"/>`;
    pres = pres.replace(new RegExp(`(<p:sldId id="\\d+" r:id="${aposRid}"/>)`), `$1${entrada}`);
    zip.file('ppt/presentation.xml', pres);
    return { num: novoNum, rid: novoRid };
  }

  // Gera as linhas (miniatura + texto) de uma página e devolve { xml, relsExtra }
  async function linhasDaPagina(zip, itens, relsXml, idBase) {
    const porCol = Math.min(CFG.linhasPorColuna, Math.ceil(itens.length / CFG.colunas));
    const altLinha = Math.min(CFG.altLinhaMax, Math.floor(CFG.areaAltura / porCol));
    const thumbLado = altLinha - 80000;
    const fonte = altLinha >= 600000 ? CFG.fonte : 1700;
    let shapes = '';
    let rels = relsXml;
    let id = idBase;

    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      const col = Math.floor(i / porCol);
      const lin = i % porCol;
      const xCol = CFG.x0 + col * CFG.largCol;
      const yLin = CFG.y0 + lin * altLinha;
      const yBox = yLin + Math.round((altLinha - thumbLado) / 2);

      const mini = it.ph ? await baixarMini(it.ph) : null;
      if (mini) {
        const caminho = `ppt/media/${mini.nome}`;
        if (!zip.file(caminho)) zip.file(caminho, mini.dados);
        const rid = 'rId' + proximoRid(rels);
        rels = rels.replace('</Relationships>',
          `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mini.nome}"/></Relationships>`);
        const esc_ = Math.min(thumbLado / mini.w, thumbLado / mini.h);
        const cx = Math.round(mini.w * esc_), cy = Math.round(mini.h * esc_);
        const px = xCol + Math.round((thumbLado - cx) / 2);
        const py = yBox + Math.round((thumbLado - cy) / 2);
        shapes += `<p:pic><p:nvPicPr><p:cNvPr id="${id++}" name="MiniLista ${i + 1}" descr="${esc(it.nome)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
          `<p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
          `<p:spPr><a:xfrm><a:off x="${px}" y="${py}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
      }

      const xTxt = xCol + thumbLado + CFG.gap;
      const wTxt = CFG.largCol - thumbLado - CFG.gap - 100000;
      shapes += `<p:sp><p:nvSpPr><p:cNvPr id="${id++}" name="TextoLista ${i + 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm><a:off x="${xTxt}" y="${yLin}"/><a:ext cx="${wTxt}" cy="${altLinha}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
        `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>` +
        `<a:p>${run(it.qtd + '  ' + it.nome, fonte)}</a:p></p:txBody></p:sp>`;
    }
    return { shapes, rels };
  }

  // slideNum: número do arquivo do slide da lista (EXTRAS_SLIDE_MAP[combo])
  // itens: resultado de itensDaLista(...)
  async function montarListaEquipamentos(zip, slideNum, itens) {
    const slidePath = `ppt/slides/slide${slideNum}.xml`;
    const relsPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
    if (!zip.file(slidePath) || !zip.file(relsPath) || !itens.length) return;

    const xmlBase = removerCaixasDeLista(await zip.file(slidePath).async('string'));
    const relsBase = await zip.file(relsPath).async('string');

    const cap = CFG.colunas * CFG.linhasPorColuna;
    const paginas = Math.ceil(itens.length / cap);
    const porPagina = Math.ceil(itens.length / paginas);

    const presRels = await zip.file('ppt/_rels/presentation.xml.rels').async('string');
    const m = presRels.match(new RegExp(`<Relationship Id="(rId\\d+)"[^>]*Target="slides/slide${slideNum}\\.xml"`)) ||
              presRels.match(new RegExp(`<Relationship [^>]*Target="slides/slide${slideNum}\\.xml"[^>]*Id="(rId\\d+)"`));
    let ridAnterior = m ? m[1] : null;

    for (let p = 0; p < paginas; p++) {
      const lote = itens.slice(p * porPagina, (p + 1) * porPagina);
      let alvoPath = slidePath, alvoRels = relsPath;

      if (p > 0) {
        if (!ridAnterior) break;
        const novo = await duplicarSlide(zip, slideNum, xmlBase, relsBase, ridAnterior);
        alvoPath = `ppt/slides/slide${novo.num}.xml`;
        alvoRels = `ppt/slides/_rels/slide${novo.num}.xml.rels`;
        ridAnterior = novo.rid;
      }

      const relsAtual = p === 0 ? relsBase : await zip.file(alvoRels).async('string');
      const { shapes, rels } = await linhasDaPagina(zip, lote, relsAtual, 2000 + p * 200);
      zip.file(alvoPath, xmlBase.replace('</p:spTree>', shapes + '</p:spTree>'));
      zip.file(alvoRels, rels);
    }
  }

  window.itensDaLista = itensDaLista;
  window.montarListaEquipamentos = montarListaEquipamentos;
})();
