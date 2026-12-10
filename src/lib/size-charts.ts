/**
 * Tablas oficiales de tallas, transcritas de las guías que ve el cliente en la ficha ("Guía de tallas").
 * - Converse y Skechers: guías de One Star del 4 dic 2026 (US | COL | CM), en `public/size-guides/*.jpg`.
 * - Hoka y Vans: guías de `public/size-guides/`.
 * El asistente las usa para convertir talla colombiana / EU / CM a la talla del catálogo (US).
 * El bot de WhatsApp (n8n) lleva estas mismas tablas en su prompt: si cambia una guía, actualizar las dos.
 */
export const SIZE_CHARTS = `HOKA HOMBRE (COL | US | EU | CM)
38|7|40|25 · 38.5|7.5|40.5|25.5 · 39|8|41|26 · 39.5|8.5|42|26.5 · 40|9|42.5|27 · 40.5|9.5|43|27.5 · 41|10|44|28 · 41.5|10.5|44.5|28.5 · 42|11|45|29 · 43|12|46|30

HOKA MUJER (COL | US | EU | CM)
35|5|36|22 · 35.5|5.5|36.5|22.5 · 36|6|37|23 · 36.5|6.5|37.5|23.5 · 37|7|38|24 · 37.5|7.5|38.5|24.5 · 38|8|39|25 · 38.5|8.5|40|25.5 · 39|9|40.5|26 · 39.5|9.5|41|26.5 · 40|10|42|27

CONVERSE ADULTOS UNISEX (US | COL | CM). En la tienda los Converse de adulto, también los de mujer, se venden en esta talla US unisex.
3|35|22 · 3.5|36|22.5 · 4|36.5|23 · 4.5|37|23.5 · 5|37.5|24 · 5.5|38|24.5 · 6|38.5|24.5 · 6.5|39|25 · 7|40|25.5 · 7.5|41|26 · 8|41.5|26.5 · 8.5|42|27 · 9|42.5|27.5 · 9.5|43|28 · 10|43.5|28.5 · 10.5|44|29 · 11|44.5|29.5

CONVERSE MUJER (US MUJER | COL | CM). La talla US de mujer es la unisex + 2: para buscar en la tienda, réstale 2 (7 US mujer = talla 5 de la tienda).
5|35|22 · 5.5|36|22.5 · 6|36.5|23 · 6.5|37|23.5 · 7|37.5|24 · 7.5|38|24.5 · 8|38.5|24.5 · 8.5|39|25

CONVERSE INFANTIL (US KIDS | COL | CM)
5|21|12.5 · 6|22|13 · 7|23|14 · 8|24|15 · 9|25|15.5 · 10|26|16.5

CONVERSE JUNIOR (US JUNIOR | COL | CM). En la tienda aparecen con J: 11J, 12J, 13J, 1J…
11|29|17 · 12|30|18 · 13|31|19 · 1|32|19.5 · 1.5|33|20 · 2|33.5|20.5 · 2.5|34|21

VANS HOMBRE (TALLA PÁGINA US MEN | COL | CM)
4|35|22 · 4.5|35.5|22.5 · 5|36|23 · 5.5|36.5|23.5 · 6|37|24 · 6.5|37.5|24.5 · 7|38|25 · 7.5|38.5|25.5 · 8|39|26 · 8.5|39.5-40|26.5 · 9|40|27 · 9.5|41|27.5 · 10|42|28 · 10.5|42.5|28.5 · 11|43|29 · 11.5|43.5|29.5 · 12|44|30 · 13|45|31

VANS MUJER (TALLA PÁGINA US MEN | COL MUJER | CM)
4|35-35.5|22 · 4.5|36|22.5 · 5|36.5|23 · 5.5|37|23.5 · 6|37.5|24 · 6.5|38|24.5 · 7|38.5|25 · 7.5|39|25.5 · 8|39.5|26 · 8.5|40|26.5 · 9|40.5|27 · 9.5|41|27.5 · 10|41.5|28 · 10.5|42.5|28.5 · 11|43|29 · 11.5|43.5|29.5 · 12|44|30 · 13|45|31

VANS NIÑOS JUNIOR (TALLA PÁGINA US KIDS | COL | CM)
10.5|27|15.5 · 11|27.5|16 · 11.5|28|16.5 · 12|29|17 · 12.5|30|17.5 · 13|30.5|18 · 13.5|31|18.5 · 1|31.5|19 · 1.5|32|19.5 · 2|32.5|20 · 2.5|33|20.5 · 3|34|21

SKECHERS HOMBRE (US | COL | CM)
7|39.5|25 · 7.5|40|25.5 · 8|41|26 · 8.5|41.5|26.5 · 9|42.5|27 · 9.5|43|27.5 · 10|43.5|28 · 10.5|44|28.5 · 11|45|29

SKECHERS MUJER (US MUJER | COL | CM)
5|35|22 · 5.5|35.5|22.5 · 6|36|23 · 6.5|36.5|23.5 · 7|37|24 · 7.5|37.5|24.5 · 8|38|25 · 8.5|38.5|25.5 · 9|39|26

SKECHERS KIDS (US KIDS | COL | CM)
5|21|11 · 6|22|12 · 7|23|13 · 8|24|14 · 9|25|15 · 10|26|16

SKECHERS JUNIOR (US JUNIOR | COL | CM). En la tienda, de la 11 a la 2.5 aparecen con J (11J, 12J…); de la 3 a la 7.5, sin J.
11|28|17 · 11.5|28.5|17.5 · 12|29|18 · 12.5|29.5|18.5 · 13|30|19 · 13.5|30.5|19.5 · 1|31|20 · 1.5|31.5|20.5 · 2|32|21 · 2.5|32.5|21.5 · 3|33|22 · 3.5|33.5|22.5 · 4|34|23 · 4.5|34.5|23.5 · 5|35|24 · 5.5|35.5|24.5 · 6|36|25 · 6.5|36.5|25.5 · 7|37|26 · 7.5|37.5|26.5`
