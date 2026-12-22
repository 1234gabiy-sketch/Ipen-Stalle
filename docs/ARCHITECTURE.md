# Ipen Stalle — arquitetura técnica

## Estado do repositório

A implementação atual é um protótipo executável em Node.js, Express, Socket.io e Three.js. Esta arquitetura documenta a evolução necessária para uma versão competitiva; não descreve funcionalidades ainda não implementadas como se já existissem.

## Serviços e responsabilidades

- **HTTP/API:** serve o cliente, health check e catálogo de lobbies públicos.
- **Lobby/matchmaking:** cria salas públicas/privadas, gere códigos, prontidão e modo. O criador apenas pode alternar Normal/Ranqueada.
- **Game host:** simula jogadores, combate, recursos, estruturas e círculo seguro. O servidor é a autoridade do estado.
- **Persistência (fase seguinte):** PostgreSQL para contas, estatísticas, inventário cosmético e ranking.
- **Coordenação distribuída (fase seguinte):** Redis para filas, presença, leases e alocação de hosts regionais.

## Regras de matchmaking

1. Uma sala privada é acessível por código; uma sala pública aparece no catálogo.
2. Um membro pode marcar/desmarcar Pronto.
3. A transição só é permitida quando todos os membros estão prontos e a party cumpre o mínimo de jogadores.
4. A party é indivisível: todos os seus membros são colocados na mesma partida.
5. O allocator procura uma partida do mesmo modo com espaço suficiente; caso não exista, cria uma nova.
6. Nenhum bot é criado. Uma partida pode aguardar jogadores humanos; não se deve simular participantes.
7. O modo fica bloqueado depois de existir prontidão na sala, para impedir alteração oportunista.

## Autoridade e segurança

O cliente envia intenções, nunca resultados. O host deve validar:
- frequência e sequência dos inputs;
- velocidade, aceleração, salto, colisões e limites do mapa;
- origem, direção, cadência, munição, recarga e linha de visão dos disparos;
- distância, custo, colisão e sobreposição das construções;
- proximidade e cooldown dos recursos recolhidos;
- transições de estado e condições de vitória.

Aplicar limites por socket, validação de payloads, reconexão com token, logs de auditoria e proteção contra spam. Não aceitar posição, dano, munição ou recursos finais enviados pelo cliente.

## Tick e sincronização

Alvo inicial: 20–30 ticks/s no servidor. Usar snapshots com número de sequência e timestamp; interpolação no cliente para entidades remotas. A próxima etapa deve adicionar previsão local e reconciliação do jogador local, mantendo o servidor como autoridade.

## Personagem

O corpo é composto por exatamente 11 cubos:
- cabeça: 1;
- tronco superior e inferior: 2;
- braços: 4;
- pernas: 4.

Os cubos são filhos de grupos de articulação (ombros, cotovelos, ancas e joelhos). Acessórios cosméticos usam geometrias não cúbicas separadas e não alteram a contagem dos 11 cubos corporais.

## Armas — balance inicial

| Item | Dano | Cadência/cooldown | Alcance | Munição | Função |
|---|---:|---:|---:|---:|---|
| Bengala-espingarda | 42 | 850 ms | 48 m | 24 | Curto alcance, recuo elevado |
| Pistola de duelo | 24 | 320 ms | 65 m | 48 | Precisão e cadência |
| Guarda-chuva balístico | 70 | 1400 ms | 90 m | 8 | Precisão, recuo elevado |
| Relógio de bolso | +35 escudo | 12000 ms | Pessoal | 3 | Defesa, sem dano |
| Candelabro | 9 | 120 ms | 12 m | 80 | Curto alcance |

Os valores são parâmetros provisórios e precisam de testes de balanceamento. O relógio é utilitário; o guarda-chuva combina proteção visual/defensiva com disparo de precisão numa implementação completa.

## Construção e recursos

Parede e rampa devem ter grelha de colocação, custo, limite de distância, validação de colisão e integridade própria. Recursos devem existir como pickups no mundo e ser recolhidos por proximidade/interação validada no servidor. O cliente não pode pedir incrementos arbitrários.

## Mobile e acessibilidade

A interface adapta-se a ecrãs táteis, com joystick virtual e botões contextuais. O próximo marco deve acrescentar sensibilidade tátil, escala de HUD, remapeamento de teclas, suporte a gamepad e persistência de preferências. Os controlos de áudio só devem ser apresentados como funcionais quando existirem canais de áudio e efeitos ligados aos respetivos volumes.

## Deploy e operação

Para produção: separar API/lobby e game hosts, colocar Redis e PostgreSQL geridos, executar hosts em regiões próximas dos jogadores, adicionar métricas (tick time, RTT, packet loss, players per room), tracing, logs estruturados, health/readiness probes e testes de carga. Nunca depender de memória local do processo para filas ou estado que precise de sobreviver a reinícios.

## Implementado nesta fase

- Estado inicial de jogador partilhado entre criação de partidas e entrada numa partida em curso, incluindo posição vertical e velocidade vertical.
- Recolha de 30 pickups por partida (madeira, pedra e metal), com identificador emitido pelo servidor e validação de proximidade de 3 metros. O cliente só pede a recolha; nunca escolhe a quantidade.
- Construção limitada a parede/rampa, custo de madeira, limites do mapa e intervalo mínimo entre colocações.
- Inputs de movimento normalizados no servidor; a direção de disparo é comparada com a orientação mais recente aceite.
- HUD de recursos e controlo tátil para recolha.

## Sistemas de Battle Royale adicionados

- Arena visual de 960 × 960 unidades, com 16 casas, 16 baús partilhados e 8 motas.
- 48 pickups de materiais por partida; baús entregam armas e munições através de validação do servidor.
- Inventário de quatro slots, começando apenas com punhos. Troca de arma limitada aos slots realmente ocupados.
- Disparos com direção frontal alinhada ao eixo local -Z do avatar, validação de cadência/munição e efeitos de projétil visíveis no cliente.
- Entrada por queda desde um helicóptero; a prancha abre perto do solo para reduzir a velocidade. A física do servidor aplica dano se a velocidade de impacto for demasiado alta.
- Motos montáveis, com velocidade superior à corrida, posição sincronizada pelo servidor e animação de rodas.
- Ecrãs de vitória/eliminação e ações para criar novo lobby ou sair da partida.

Controlos: WASD para mover, Shift para correr, Espaço para saltar, rato para apontar, clique para disparar, F para materiais, G para baús, V para montar/desmontar moto, 1–4 para selecionar armas e Q/E para construir.

## Testes de aceitação

- 2+ clientes reais entram e jogam sem bots.
- Uma party inteira entra na mesma partida.
- Nenhum jogador inicia antes de todos estarem prontos.
- Só o criador alterna o modo, sem expulsar jogadores nem obter vantagens.
- A lotação nunca excede o limite.
- O servidor rejeita tiros fora de cadência, sem munição ou fora do alcance.
- O servidor rejeita construção sem recursos ou fora da distância permitida.
- O círculo causa dano fora da zona e termina a partida quando resta um sobrevivente.
- Os 11 cubos corporais existem em cada avatar; cosméticos não são contados como cubos corporais.
- Os controlos básicos funcionam em rato/teclado e toque.
