# Localização — como funciona e como testar

## Como funciona (builds 1.4 com "presença parado")
- **Em movimento** (a pé, autocarro, comboio): GPS preciso; o telemóvel envia a posição com frequência (até de 5 em 5 s em transporte).
- **Parado** (≥2 min de posições juntas, 30–80 m conforme a precisão): o telemóvel envia **uma vez** "estou parado aqui" e desliga o GPS. O servidor mantém a pessoa visível enquanto o telemóvel **confirmar** que continua ali; sem confirmações, deixa de aparecer ao fim de **45 min**.
  - **iPhone:** arma uma geofence de 150 m no iOS e fica só com Wi-Fi/antenas. A geofence relança a Margot mesmo que tenha sido fechada.
  - **Android:** arma uma geofence de 150 m no Google Play Services, que acorda a app mesmo depois de a Samsung/Xiaomi a matarem.
  - Enquanto a app está viva, renova "continuo aqui" de 10 em 10 min, sem GPS.
  - **iPhone com a app encerrada:** 5 min depois da última confirmação, o servidor envia uma notificação silenciosa de localização (`LocationRecovery` + extensão `MargotLocationProbe`); a resposta renova. Sem resposta, tenta de novo a cada 3–8 min. Requer no serviço `app-location-recovery` da VM: `MARGOT_LOCATION_RECOVERY_ENABLED=1` e `MARGOT_LOCATION_RECOVERY_MEMBERS` com os testers (ou `*`).
- **Sair do sítio** (geofence, posição longe ou passos a andar): volta logo ao GPS e diz ao servidor que já não está ali.
- **Builds antigas** não mudam nada: continuam com a regra dos 10 min.
- **Servidor:** `config/proximity.php` → `'presence' => 'testers'` (só testers). Para desligar sem deploy: variável `MARGOT_PRESENCE=off`. Para todos: `'all'`.

- **Bateria** (sem carregar): ≤15% → validade 20 min e confirma de 5 em 5 min; ≤8% → 10 min; ≤2% → deixa de aparecer (o telemóvel vai desligar-se).

**Limites conhecidos**
- Telemóvel desligado com bateria boa, ou a pessoa sai de casa **sem dados móveis**: ninguém consegue saber; continua a aparecer no sítio antigo no máximo 45 min (simulação: ~35 min). Com bateria a acabar, no máximo ~10 min.
- **Android com o serviço morto pelo sistema** (Samsung/Xiaomi) e parado: ainda não há notificação silenciosa no Android → aparece até 45 min depois da última confirmação; o vigilante (15 min) religa o serviço se a Margot estiver isenta da otimização de bateria. Sair do sítio continua a ser detetado pela geofence.
- O iOS pode demorar 1–5 min a avisar a saída da geofence com a app fechada. Com a app viva, a primeira posição Wi-Fi longe resolve mais cedo.
- Sem "Sempre"/"Permitir sempre" não há geofence: a validade de parado baixa para 15 min (iPhone) ou 30 min (Android).

## 0. Preparar (uma vez)
1. phpMyAdmin → SQL → correr `database/location-presence.sql` (cria `localizacao_presenca`) **antes** do merge.
2. iPhone: Xcode → ▶︎ Run → quando a app abrir, **■ Stop** → abrir a Margot **pelo ícone** (com o Xcode ligado, o iOS mata a app quando a ligação cai e o teste fica falso).
3. Android: Android Studio → ▶︎ Run no emulador/telemóvel.
4. Permissões: localização **Sempre / Permitir sempre** e **Localização exata** ligada; notificações.

## 1. Ver o que está a acontecer
**Servidor (phpMyAdmin)** — posição e presença:
```sql
SELECT lm.membro_id, lm.precisao_m, TIMESTAMPDIFF(SECOND, lm.atualizada_em, UTC_TIMESTAMP()) AS idade_s,
       lp.valida_ate AS parado_ate
FROM localizacao_membro lm
LEFT JOIN localizacao_presenca lp ON lp.membro_id COLLATE utf8mb4_unicode_ci = lm.membro_id COLLATE utf8mb4_unicode_ci
WHERE lm.membro_id IN ('<id-conta-iphone>', '<id-conta-android>');
```
`parado_ate` preenchido = o servidor considera a pessoa parada até essa hora (UTC).

**iPhone:** app **Consola** do Mac → escolher o iPhone → filtrar `LOCATION_PRESENCE` (`stationary`, `renew`, `moving`).

**Android:**
```bash
adb logcat -s MargotLocation
```
O último evento (`presence_stationary`, `geofence_exit`, `geofence_restart`…) também chega à tabela `localizacao_dispositivo_estado`.

## 2. Cenários (cada um ~15 min, telemóvel pousado)
| # | Situação | Esperado |
|---|---|---|
| 1 | App aberta, parado | Visível sempre |
| 2 | Segundo plano, parado 30 min | Visível sempre; `parado_ate` ≈ agora + 45 min (vai avançando); Consola: `stationary`, depois `renew` de 10 em 10 min |
| 3 | **App fechada** (iPhone: deslizar para cima; Android: `adb shell am kill com.margot.app`), parado 60 min | **Visível sempre** (iPhone: a notificação silenciosa renova de ~5 em 5 min) |
| 4 | Parado e depois andar 300 m (app em segundo plano) | Deixa de aparecer no sítio antigo em 1–3 min; volta a enviar a posição nova |
| 5 | App fechada, parado, depois andar 300 m | A geofence acorda a app; deixa o sítio antigo em ~1–5 min |
| 6 | Autocarro/carro | Nunca "parado" em andamento; posições frequentes |
| 7 | Modo de baixo consumo ligado durante o 2 | Continua visível |
| 8 | Wi-Fi → dados móveis, sem rede 5 min | Continua visível (a presença está no servidor); ao voltar a rede, renova |
| 9 | Paragem forçada no Android | Para até abrir a app (regra do Android) |

## 3. Bateria
iPhone: Definições → Bateria → Margot (comparar 1 dia). Android:
```bash
adb shell dumpsys batterystats --reset
```
Depois de 1 h parado em segundo plano:
```bash
adb shell dumpsys batterystats com.margot.app | grep -iE "gps|location|wake"
```

## Testes automáticos (sem telemóveis)
- `composer test` inclui `tests/location-presence.php`: regras do servidor e simulação de bar 3 h, app morta, sair do bar, bateria a acabar, builds antigas.
- `composer test` inclui também `tests/location-authorization.php`: 90 dias sem abrir a app, só com os envios do telemóvel (a autorização de 30 dias renova-se com o uso).
- `python3 tests/run-ios-location-relaunch.py`: iPhone (parado, renovação, sair, geofence, autocarro, engarrafamento).
- `./gradlew :app:testDebugUnitTest`: Android (`PresenceDetectorTest`).
