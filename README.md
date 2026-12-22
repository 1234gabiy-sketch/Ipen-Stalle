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
