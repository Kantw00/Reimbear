import { rate } from '../option.ts'
import type { CountryRules } from '../types.ts'

// VAT of the mainland and the Balearic Islands: the Canary Islands, Ceuta and Melilla have other taxes. The rates of
// 7.5%, 5% and 2% were temporary, for food.
// The order on mileage names no vehicle. Only the car is confirmed.
export const ES: CountryRules = {
  country: 'ES',
  vat: [
    { from: '2024-01-01', value: { standard: 2100, reduced: [1000, 500, 400] } },
    { from: '2024-10-01', value: { standard: 2100, reduced: [1000, 750, 400, 200] } },
    { from: '2025-01-01', value: { standard: 2100, reduced: [1000, 400] } },
  ],
  mileage: [
    {
      from: '2023-07-17',
      value: [rate('car', null, 'EUR', '0.26')],
    },
  ],
  electricSupplementPercent: null,
  retentionYears: 6,
  checked: false,
  sources: [
    { topic: 'vat', url: 'https://ec.europa.eu/taxation_customs/tedb/#/home', readOn: '2026-12-26', confirmed: true },
    {
      topic: 'vat',
      url: 'https://www.hacienda.gob.es/GabineteMinistro/Notas%20Prensa/2023/CONSEJO-DE-MINISTROS/27-12-23-NP-CM-RDL-ANTICRISIS.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://sede.agenciatributaria.gob.es/Sede/iva/novedades-iva/novedades-normativa-2024/principales-novedades-tributarias-introducidas-real-junio.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://www.iberley.es/noticias/medidas-de-indole-fiscal-33718',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://europa.eu/youreurope/business/finance-and-tax/vat/vat-rules-rates/index_en.htm',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'vat',
      url: 'https://taxsummaries.pwc.com/spain/corporate/other-taxes',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.boe.es/boe/dias/2023/07/17/pdfs/BOE-A-2023-16461.pdf',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://sede.agenciatributaria.gob.es/Sede/en_gb/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025/c03-rendimientos-trabajo/consideracion-fiscal-dietas-asignaciones-gastos-viaje/gastos-locomocion.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'mileage',
      url: 'https://www.vademecumlegal.es/irpf/marginales/desplazamiento-vehiculo-propio-10695',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://www.boe.es/buscar/act.php?id=BOE-A-1885-6627',
      readOn: '2026-12-26',
      confirmed: true,
    },
    {
      topic: 'retention',
      url: 'https://sede.agenciatributaria.gob.es/Sede/en_gb/impuesto-sobre-sociedades/gestion-impuesto-sobre-sociedades/obligaciones-contables-registrales/conservacion-libros.html',
      readOn: '2026-12-26',
      confirmed: true,
    },
  ],
}
