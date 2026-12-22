import { describe, it, expect } from "vitest";
import {
  decodificarEntidadesHtml,
  limparUrlMarketplace,
  extrairAsinAmazon,
  inferirTituloDoSlugUrl,
  montarConsultasComparador,
  pontuarCandidatoComparador,
  parseCardsComparadorHtml,
  validarUrlPublicaMarketplace,
} from "./marketplaceLinkExtractor";

describe("marketplaceLinkExtractor (sem IA)", () => {
  it("limpa URL patrocinada da Amazon para o link canônico /dp/ASIN", () => {
    const raw = new URL(
      "https://www.amazon.com.br/sspa/click?ie=UTF8&url=%2FNotebook-Dell-Inspiron-I15-I1300-A30P-Carbono%2Fdp%2FB0FHCHBRGF%2Fref%3Dsr_1_1_sspa"
    );
    expect(extrairAsinAmazon(raw)).toBe("B0FHCHBRGF");
    expect(limparUrlMarketplace(raw).toString()).toBe("https://www.amazon.com.br/dp/B0FHCHBRGF");
  });

  it("remove parâmetros de rastreamento do Mercado Livre, KaBuM e Casas Bahia", () => {
    const ml = limparUrlMarketplace(
      new URL(
        "https://www.mercadolivre.com.br/notebook-dell-latitude-5400/p/MLB2010942224?pdp_filters=item_id%3AMLB4860614287&matt_tool=87164264&gclid=abc123&cq_src=google_ads"
      )
    );
    expect(ml.toString()).toBe(
      "https://www.mercadolivre.com.br/notebook-dell-latitude-5400/p/MLB2010942224?pdp_filters=item_id%3AMLB4860614287"
    );

    const cb = limparUrlMarketplace(
      new URL(
        "https://www.casasbahia.com.br/notebook-asus-vivobook-go-e1504ga-nj447/p/1565352996?utm_campaign=DescontoEspecial&utm_source=Google"
      )
    );
    expect(cb.toString()).toBe(
      "https://www.casasbahia.com.br/notebook-asus-vivobook-go-e1504ga-nj447/p/1565352996"
    );
  });

  it("extrai título limpo do slug e monta consultas focadas no código do modelo", () => {
    const slug = inferirTituloDoSlugUrl(
      new URL(
        "https://www.casasbahia.com.br/notebook-asus-vivobook-go-e1504ga-intel-core-i3-n305-4gb-ram-256gb-ssd-linux-keepos-tela-156-quot-fhd-silver-nj447/p/1565352996"
      )
    );
    expect(slug).toContain("e1504ga");
    expect(slug).toContain("nj447");

    const queries = montarConsultasComparador(slug);
    expect(queries.length).toBeGreaterThan(0);
    expect(queries[0]).toContain("e1504ga");
    expect(queries[0]).toContain("nj447");
  });

  it("rejeita acessórios (memória/bateria) quando o produto alvo é um notebook", () => {
    const ref = "Notebook Dell Latitude 5400 i7 8665u 16gb nvme 256gb";
    const bateria = pontuarCandidatoComparador(ref, {
      titulo: "Bateria Para Notebook Dell Latitude 5400 5401 5410 Preto",
      precoUnitario: 427.41,
      imagemUrl: "https://image.zst.com.br/bateria.jpg",
    });
    const memoria = pontuarCandidatoComparador(ref, {
      titulo: "Memoria Dell Latitude 5400 - BestBattery",
      precoUnitario: 322.91,
      imagemUrl: "https://image.zst.com.br/mem.jpg",
    });
    const notebook = pontuarCandidatoComparador(ref, {
      titulo: "Dell Notebook Latitude 5000 5400 de 14 polegadas Core i5 8GB SSD 256GB",
      precoUnitario: 9849,
      imagemUrl: "https://i.zst.com.br/thumbs/notebook.jpg",
    });

    expect(bateria.score).toBeLessThan(0);
    expect(memoria.score).toBeLessThan(0);
    expect(notebook.score).toBeGreaterThan(20);
  });

  it("faz parsing pareado de cards do comparador Buscapé/Zoom", () => {
    const sampleHtml = `
      <div data-testid="product-card::card">
        <img src="https://image.zst.com.br/A1_375_375.jpg" />
        <h2 data-testid="product-card::name">Notebook ASUS Vivobook Go 15 E1504TA-BQ243WS</h2>
        <p data-testid="product-card::price">R$ 1.979,10</p>
      </div>
    `;
    const cards = parseCardsComparadorHtml(sampleHtml);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      titulo: "Notebook ASUS Vivobook Go 15 E1504TA-BQ243WS",
      precoUnitario: 1979.1,
      imagemUrl: "https://image.zst.com.br/A1_375_375.jpg",
    });
  });

  it("bloqueia endereços internos, IPs literais e portas não padronizadas", async () => {
    await expect(validarUrlPublicaMarketplace("http://127.0.0.1:3000/")).rejects.toThrow();
    await expect(validarUrlPublicaMarketplace("http://localhost:3000/")).rejects.toThrow();
    await expect(validarUrlPublicaMarketplace("http://169.254.169.254/latest/meta-data")).rejects.toThrow();
    await expect(validarUrlPublicaMarketplace("https://www.kabum.com.br:8080/produto/1")).rejects.toThrow();
  });

  it("preserva espaços e acentos em português ao decodificar títulos HTML/JSON", () => {
    expect(
      decodificarEntidadesHtml(
        "Cadeira&nbsp;Ergon&ocirc;mica Girat&oacute;ria\u00a0c/ Regula\\u00e7\\u00e3o &amp; Bra&ccedil;o 3D"
      )
    ).toBe("Cadeira Ergonômica Giratória c/ Regulação & Braço 3D");
  });
});
