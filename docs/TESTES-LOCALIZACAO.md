# Testes de localização — iPhone real + emulador Android

Objetivo: confirmar que duas contas a ≤100 m se veem no canvas com a app aberta, em segundo plano e encerrada, e que a bateria não dispara. Uma das contas deve ser **tester** (`config/proximity.php`).

## 0. Preparar (uma vez)
1. phpMyAdmin → SQL → correr `database/location-device-status.sql` (cria a tabela de diagnóstico).
2. Subir a build: Android `versionCode` 7 → 8 em `android/app/build.gradle`; iOS: Build +1 no Xcode.
3. `npx cap sync` na raiz; abrir `ios/App/App.xcodeproj` (Run no iPhone) e `android/` no Android Studio (Run no emulador).
4. Em ambos: permitir localização **Sempre / Permitir sempre** e notificações. No Android, também testar uma vez com **Só durante a utilização**.

## 1. Ver o que está a acontecer
**Servidor (phpMyAdmin)** — frescura das duas contas de teste:
```sql
SELECT membro_id, precisao_m, atualizada_em, TIMESTAMPDIFF(SECOND, atualizada_em, UTC_TIMESTAMP()) AS idade_s
FROM localizacao_membro WHERE membro_id IN ('<id-conta-iphone>', '<id-conta-android>');
```
Diagnóstico de cada aparelho: consulta comentada no fim de `database/location-device-status.sql`.

**Android (Terminal):**
```bash
adb logcat -s MargotLocation
```
```bash
adb shell dumpsys activity services com.margot.app | grep -i BackgroundLocationService
```
```bash
adb shell dumpsys location | grep -i -A2 margot
```

**iPhone:** Xcode → Debug Navigator → *Energy Impact*; app *Consola* do Mac (escolher o iPhone), filtrar `LOCATION_REST` (parado: `still-here` = confirmou pela geofence sem GPS; `precise check` = ligou o GPS no máximo 15 s), `scene-recovery` ou `LOCATION_RECOVERY`.

**Validade no servidor:** temporariamente 5 min (`WebSocket::LOCALIZACAO_MAXIMA_IDADE_SEGUNDOS = 300`). Sem envio há mais de 5 min, a pessoa desaparece.

## 2. Pôr os dois no mesmo sítio
- **Emulador:** `adb emu geo fix <longitude> <latitude>` (longitude primeiro!), ou *Extended controls → Location*.
- **iPhone:** Xcode → *Debug → Simulate Location* (ou um ficheiro GPX) — funciona com o iPhone ligado ao Mac.
- Pôr os dois a ~50 m um do outro (ex.: mudar a 4.ª casa decimal da latitude ≈ 11 m por unidade).

## 3. Cenários
| # | Situação | Como simular | Esperado |
|---|---|---|---|
| 1 | Ambos com app aberta | — | Veem-se em ≤10 s |
| 2 | Android em segundo plano | Botão Home | Continua visível; `idade_s` < 240 |
| 3 | iPhone em segundo plano, parado e com o ecrã bloqueado 20 min | Bloquear e não mexer | Continua sempre visível; `idade_s` < 240. Na Consola: `still-here` de ~3 em 3 min e `precise check` só ~de 15 em 15 min |
| 3b | iPhone parado e depois anda 200 m | Andar (ou Simulate Location) | Deixa de aparecer no sítio antigo em poucos minutos; posição nova enviada |
| 4 | App encerrada pelo sistema (Android) | `adb shell am kill com.margot.app` | Serviço volta (notificação permanente) ou, sem "Permitir sempre", aparece "toca para voltares" (≤15 min), **uma só vez** por paragem |
| 5 | App encerrada pela pessoa (iPhone) | Deslizar para cima no multitarefa | Ao mover >~100 m (Simulate Location), a app acorda sozinha e volta a enviar |
| 6 | Paragem forçada (Android) | `adb shell am force-stop com.margot.app` | **Esperado parar** até abrir a app (regra do Android, nenhuma app contorna) |
| 7 | Wi-Fi → dados móveis | `adb shell svc wifi disable` | Continua a enviar pelos dados |
| 8 | Sem rede 5 min e volta | `adb shell cmd connectivity airplane-mode enable` → `disable` | Envia logo ao voltar (não espera 2 min) |
| 9 | Modo de poupança de bateria | `adb shell settings put global low_power 1` (depois `0`) · iPhone: Modo de Baixo Consumo | Continua visível; ao sair do modo, nova posição |
| 10 | Doze (telefone parado, ecrã desligado) | `adb shell dumpsys battery unplug` → `adb shell dumpsys deviceidle force-idle` (sair: `deviceidle unforce` e `battery reset`) | **A confirmar:** ver se continua a enviar. Se não, a isenção de otimização de bateria resolve |
| 11 | Afastar a 300 m | Mudar a posição de um | Deixa de aparecer em ≤1 min |
| 12 | Localização desligada e ligada | Definições rápidas | Para ao desligar; retoma ao ligar |

## 4. Bateria (Android)
```bash
adb shell dumpsys batterystats --reset
```
Deixar 1 h parado em segundo plano e depois:
```bash
adb shell dumpsys batterystats com.margot.app | grep -iE "gps|location|wake"
```

## Limites destes testes
- O emulador não reproduz os "matadores" de bateria da Samsung/Xiaomi, nem precisão real dentro de casa (Wi-Fi/antenas). Confirmar com telemóveis Android reais dos testers via TestFlight/teste interno e com a tabela de diagnóstico.
- No iPhone, a geofence (cenário 5) precisa de movimento real ou simulado; o iOS pode demorar alguns minutos a entregar a saída da região.
