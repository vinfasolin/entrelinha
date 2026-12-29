-- Fotos no lugar dos desenhos. O texto de cada uma descreve a imagem para quem usa leitor de tela.
-- Os arquivos ficam em apps/web/public/fotos: 1600 px para a lupa e 720 px para as listas.
ALTER TABLE products ADD COLUMN photos jsonb NOT NULL DEFAULT '[]';

UPDATE products p SET
  description = d.description,
  composition = coalesce(d.composition, p.composition),
  photos = (
    SELECT jsonb_agg(jsonb_build_object(
      'url', '/fotos/' || p.slug || '-' || n || '.webp',
      'thumbUrl', '/fotos/' || p.slug || '-' || n || '-720.webp',
      'alt', alt) ORDER BY n)
    FROM unnest(d.alts) WITH ORDINALITY AS a(alt, n)
  )
FROM (VALUES
  ('camiseta-nota-de-rodape', 'Malha encorpada em rosa antigo, com ombro caído e modelagem ampla. O detalhe está no caimento.', NULL, ARRAY[
    'Camiseta rosa pendurada em uma arara branca', 'Camiseta rosa na arara, vista de lado',
    'Camiseta rosa usada por dentro da calça jeans', 'Pessoa sorrindo com a camiseta rosa']),
  ('moletom-capitulo-um', 'Capuz amplo, mangas longas e um tom cru que combina com tudo. Para começar o dia sem pressa.', NULL, ARRAY[
    'Pessoa ajeita o capuz do moletom cru, de frente', 'Moletom cru de perfil, com o capuz erguido',
    'Moletom cru de costas, com o capuz erguido', 'Detalhe do capuz do moletom cru, de costas']),
  ('camisa-margem', 'Listras finas em azul e branco, com colarinho e punhos lisos, como a margem de uma folha.', NULL, ARRAY[
    'Pessoa abotoa a camisa listrada azul e branca', 'Detalhe das listras, do colarinho e do punho branco',
    'Camisa listrada fechada, de frente', 'Camisa listrada usada para fora da calça jeans']),
  ('bolsa-biblioteca', 'Lona crua, alças longas para o ombro e espaço para cinco livros.', NULL, ARRAY[
    'Bolsa de lona crua no ombro, de perfil', 'Pessoa segura a bolsa de lona crua pela alça',
    'Bolsa de lona crua vista de perto', 'Bolsa de lona crua vazia, segura pelas alças']),
  ('bone-parenteses', 'Frente branca, aba preta e tela nas laterais, que fecham a cabeça como um par de parênteses.', 'Frente em poliéster, laterais em tela, fecho regulável', ARRAY[
    'Boné de frente branca e aba preta, visto de frente', 'Pessoa segura a aba do boné',
    'Boné de perfil, com a tela preta na lateral', 'Boné visto de baixo, com a aba preta em destaque']),
  ('meia-ponto-e-virgula', 'Cano curto e malha macia, em branco. Uma pausa discreta entre o sapato e a barra da calça.', NULL, ARRAY[
    'Par de meias brancas de cano curto, na ponta dos pés', 'Meias brancas com calça de veludo marrom',
    'Meias brancas em movimento, de lado'])
) AS d(slug, description, composition, alts)
WHERE p.slug = d.slug;

ALTER TABLE products DROP COLUMN illustration, DROP COLUMN color;
