# Anticorpo

**Um projeto pega um bug. Todos os outros podem ficar imunes.**

O Anticorpo é um acervo aberto de testes para bugs do dia a dia: a cobrança dupla, a última unidade vendida duas vezes, o reembolso pago de novo. Cada teste, chamado de **vacina**, é escrito uma vez e roda em qualquer app com API HTTP que responda em JSON, em qualquer linguagem.

[Read in English](README.md)

## Veja funcionando

Você precisa do [Node.js](https://nodejs.org) 22 ou mais novo. Nada mais é instalado.

```
npx github:Arthur4128/anticorpo demo
```

Ele abre uma loja de exemplo com 12 bugs, encontra todos e depois testa a versão curada. As mensagens do programa são em inglês.

## Teste o seu app

1. **Ligue uma vez.** Rode `npx github:Arthur4128/anticorpo prompt` e entregue o texto ao seu agente de código. Ele lê as rotas e escreve o `anticorpo.json`, que diz qual pedido faz cada papel, como "criar um pedido". Também dá para escrever à mão: veja um [exemplo](lab/node/anticorpo.json).
2. **Confira a ligação.** Rode `npx github:Arthur4128/anticorpo check`. Se estiver certa, mude `confirmed` para `true`.
3. **Rode** com o app aberto neste computador:

```
npx github:Arthur4128/anticorpo run
```

Daí em diante não há IA. Quando acha um bug, ele mostra todos os pedidos que levaram até ali. O código de saída é 1, então também serve para CI.

**Use uma cópia com dados descartáveis.** O Anticorpo cria produtos, pedidos, cobranças e contas, e não apaga nada. Ele recusa endereços fora do seu computador, a não ser que você diga o servidor com `--allow-host`. Deixe desligados os serviços reais de pagamento e de e-mail.

## Vacinas

| Vacina | O bug |
|---|---|
| [cents-drift](vaccines/cents-drift.json) | O total sai errado por uma fração de centavo |
| [coupon-reuse](vaccines/coupon-reuse.json) | Cupom de uso único funciona várias vezes |
| [double-cancel](vaccines/double-cancel.json) | Cancelar duas vezes devolve o estoque duas vezes |
| [double-click-charge](vaccines/double-click-charge.json) | Um clique duplo cobra o cliente duas vezes |
| [double-refund](vaccines/double-refund.json) | O mesmo reembolso é pago duas vezes |
| [duplicate-deposit](vaccines/duplicate-deposit.json) | O mesmo aviso de depósito é creditado duas vezes |
| [email-case](vaccines/email-case.json) | Uma letra maiúscula no e-mail cria uma segunda conta |
| [late-event](vaccines/late-event.json) | Um aviso antigo desfaz um mais novo |
| [negative-quantity](vaccines/negative-quantity.json) | Um pedido de menos três unidades é aceito |
| [overdraw](vaccines/overdraw.json) | Transferências simultâneas gastam o mesmo dinheiro duas vezes |
| [oversell](vaccines/oversell.json) | A última unidade é vendida mais de uma vez |
| [retry-charge](vaccines/retry-charge.json) | Uma nova tentativa cobra o cliente duas vezes |

Seu app não precisa ser uma loja. As vacinas de papéis que você não tem são puladas.

## Por que confiar em uma vacina

Ela só entra no acervo se passar em três apps de exemplo bem diferentes: Node em memória com REST, Python com SQLite e Go com um único endereço RPC. Em cada um, ela precisa:

- não achar nada no app saudável;
- achar o próprio bug quando ele é ligado;
- ficar quieta quando o bug ligado é outro, menos nos parentes que ela declara.

Confira com `anticorpo verify`. Cada vacina também testa antes o caminho normal. Se um pedido comum falha, a resposta é **unsure** (sem certeza), nunca "immune" (imune).

## Limites

- **Imune quer dizer "não achei", não "impossível".** Bugs de simultaneidade dependem de sorte. Essas vacinas repetem 5 rodadas e ainda podem deixar passar.
- **O resultado depende da ligação.** Um papel ligado ao pedido errado dá resposta errada. Por isso uma pessoa confirma.
- **Vários usuários, com limites.** Um papel pode abrir a própria sessão em vários pedidos, como um carrinho de visitante. Manter a mesma pessoa logada entre papéis diferentes ainda não funciona.
- **É novo.** Fora dos apps de exemplo, foi testado em um app real, o [WooCommerce](examples/woocommerce/README.md) (em inglês). Estas 12 são tipos conhecidos de bug, não cópias de incidentes específicos.

## Teve um bug que outros podem pegar?

[Conte a história](https://github.com/Arthur4128/anticorpo/issues/new?template=bug.yml), sem precisar de código, ou [escreva a vacina](docs/writing-a-vaccine.md) (guia em inglês). A vacina é um arquivo JSON sem código dentro e não escolhe qual endereço é chamado.

## Licença

[MIT](LICENSE)
