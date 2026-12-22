# Ipen Stalle

Battle Royale 3D multiplayer com estética aristocrática. Este repositório contém a primeira fatia jogável do projeto: cliente Three.js, servidor Socket.io autoritativo, salas públicas/privadas, código de convite, prontidão sincronizada, modos Normal/Ranqueada, personagens de 11 cubos, movimento, combate básico, construção e zona segura.

## Requisitos
- Node.js 18+
- npm

## Executar localmente
```bash
npm install
npm start
``
Abre http://localhost:3000 em dois ou mais navegadores/dispositivos para testar salas e PvP. O endpoint /health verifica o servidor.

## Render
- Runtime: Node
- Build command: npm install
- Start command: npm start
- Não é necessário definir PORT manualmente; Render injeta a variável.

## Controlos
PC: WASD, rato, Shift, Espaço, clique esquerdo, Q (parede), E (rampa), teclas 1-5 (armas).
Mobile: joystick virtual, botões de salto, tiro, parede e rampa. Recomenda-se orientação horizontal.

## Estado técnico e limitações conhecidas
Esta é uma base funcional de protótipo, não um lançamento competitivo de produção. A simulação de movimento é autoritativa no servidor, mas ainda não inclui reconciliação de cliente, validação anti-cheat avançada, persistência de contas, matchmaking distribuído, ranking persistente, física Rapier, inventário persistente, navegação/terreno complexo ou testes de carga. As salas e partidas vivem em memória de um único processo; para escalar, migrar estado de matchmaking para Redis e executar instâncias de partida independentes com alocação regional.

O cliente cria personagens com exatamente 11 cubos principais. Acessórios são elementos cosméticos adicionais e não fazem parte da contagem do corpo.


## Arsenal aristocrático (balance inicial)
| Arma | Dano | Cadência | Alcance | Munição inicial | Recuo/identidade |
|---|---:|---:|---:|---:|---|
| Bengala-espingarda | 42 | 0,85 s | 48 m | 24 | Recuo alto; rajada curta de impacto |
| Pistola de duelo | 24 | 0,32 s | 65 m | 48 | Recuo médio; tiro preciso |
| Guarda-chuva balístico | 70 | 1,4 s | 90 m | 8 | Recuo muito alto; disparo de precisão |
| Relógio de bolso | +35 escudo | 12 s | Pessoal | 3 | Sem projétil; pulso defensivo |
| Candelabro | 9 | 0,12 s | 12 m | 80 | Recuo baixo; dano de curta distância |

Geometria visual prevista para a próxima etapa: bengala = haste cilíndrica escura + guarda-mão dourado; pistola = caixa metálica curta + cano + punho; guarda-chuva = haste + oito varetas radiais + tecido cónico; relógio = esfera dourada + corrente; candelabro = base + três braços + chama. Os valores acima são parâmetros de balanceamento de protótipo, não estatísticas finais.

## Próximos marcos para produção
1. Substituir o movimento simplificado por Rapier 3D e colisão real de cenário/construções.
2. Implementar autoridade de combate com raycasts, cadência, munição, recuo, linha de visão e validação de origem dos disparos.
3. Criar pickups físicos de madeira/pedra/metal e inventário com limites.
4. Adicionar construção com colisão, edição/remoção e validação de sobreposição.
5. Separar lobby/matchmaker e instâncias de jogo; Redis para presença/filas e alocação regional.
6. Implementar contas, persistência de estatísticas, ranking, reconexão, rate limiting, anti-cheat e observabilidade.
7. Automatizar testes unitários, integração com vários clientes e testes de carga antes de abrir servidores públicos.

## Arquitetura e roadmap

Consulta [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) para as responsabilidades dos serviços, regras de matchmaking, autoridade, segurança, testes de aceitação e roadmap de produção. O corpo do avatar usa 11 cubos; os acessórios foram alterados para geometrias não cúbicas para preservar essa contagem.
