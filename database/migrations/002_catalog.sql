INSERT INTO products (slug, name, category, description, composition, care, price_cents, illustration, color) VALUES
('camiseta-nota-de-rodape', 'Camiseta Nota de Rodapé', 'vestuario', 'Um asterisco no peito e a explicação na barra, onde as melhores informações costumam ficar.', '100% algodão penteado, malha 30.1', 'Lavar do avesso, em água fria. Não usar secadora.', 8990, 'tee', '#d6404b'),
('moletom-capitulo-um', 'Moletom Capítulo Um', 'vestuario', 'Moletom amplo com bolso canguru que comporta um livro de bolso de até 11 × 18 cm.', '70% algodão, 30% poliéster, interior felpado', 'Lavar em água fria, com cores parecidas. Secar na horizontal.', 21990, 'hoodie', '#27477a'),
('camisa-margem', 'Camisa Margem', 'vestuario', 'Listras finas e uma linha vertical vermelha à esquerda, como em folha de caderno.', '100% algodão, tecido plano', 'Passar em temperatura média, ainda úmida.', 18990, 'shirt', '#8fb0d6'),
('bolsa-biblioteca', 'Bolsa Biblioteca', 'acessorios', 'Fundo reforçado para cinco livros e um bolso interno para o que você está lendo agora.', 'Lona de algodão 14 oz, alças costuradas em X', 'Limpar com pano úmido. Não lavar à máquina.', 12990, 'tote', '#e3b52c'),
('bone-parenteses', 'Boné Parênteses', 'acessorios', 'Um par de parênteses bordado na frente. O conteúdo é você.', 'Sarja 100% algodão, fecho regulável em metal', 'Lavar à mão. Secar à sombra.', 7990, 'cap', '#2f7d62'),
('meia-ponto-e-virgula', 'Meia Ponto e Vírgula', 'acessorios', 'Um pé leva o ponto; o outro, a vírgula. Só faz sentido usando as duas.', '78% algodão, 20% poliamida, 2% elastano', 'Lavar à máquina em ciclo delicado.', 3490, 'socks', '#7a5aa6');

INSERT INTO product_variants (product_id, size, position, stock)
SELECT p.id, v.size, v.position, v.stock
FROM products p
JOIN (VALUES
  ('tee', 'P', 1, 12), ('tee', 'M', 2, 18), ('tee', 'G', 3, 15), ('tee', 'GG', 4, 6),
  ('hoodie', 'P', 1, 5), ('hoodie', 'M', 2, 8), ('hoodie', 'G', 3, 8), ('hoodie', 'GG', 4, 0),
  ('shirt', 'P', 1, 7), ('shirt', 'M', 2, 9), ('shirt', 'G', 3, 3),
  ('tote', 'Único', 1, 25), ('cap', 'Único', 1, 14),
  ('socks', '34–38', 1, 20), ('socks', '39–43', 2, 20)
) AS v(illustration, size, position, stock) ON v.illustration = p.illustration
ORDER BY p.id, v.position;
