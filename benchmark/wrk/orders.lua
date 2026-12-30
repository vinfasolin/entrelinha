-- Cada requisição cria um pedido novo, com chave de idempotência aleatória, de uma das mil contas.
local variants = { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15 }
local f = io.open("/dev/urandom", "rb")
local a, b, c, d = f:read(4):byte(1, 4)
f:close()
math.randomseed(a + b * 256 + c * 65536 + d * 16777216)

function request()
  local key = string.format("%04x%04x-%04x-4%03x-a%03x-%04x%04x%04x",
    math.random(0, 65535), math.random(0, 65535), math.random(0, 65535), math.random(0, 4095),
    math.random(0, 4095), math.random(0, 65535), math.random(0, 65535), math.random(0, 65535))
  local body = '{"customer":{"name":"Clarice Teste","email":"clarice@example.com","phone":"11912345678"},'
    .. '"shipping":{"zip":"01310100","street":"Av. Paulista","number":"1000","district":"Bela Vista","city":"Sao Paulo","state":"SP"},'
    .. '"items":[{"variantId":' .. variants[math.random(#variants)] .. ',"quantity":1}]}'
  return wrk.format("POST", "/api/v1/orders", { ["Content-Type"] = "application/json", ["Idempotency-Key"] = key,
    ["Cookie"] = "entrelinha_session=" .. string.format("%064d", math.random(1, 1000)) }, body)
end
