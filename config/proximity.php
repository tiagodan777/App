<?php
declare(strict_types=1);

/*
 * Regras de proximidade v2 (pessoas paradas com GPS impreciso e quem viaja junto).
 * 'v2' => 'off' | 'testers' | 'all'
 * Sem deploy, a variável de ambiente MARGOT_PROXIMITY_V2 do serviço WebSocket
 * tem prioridade sobre este valor (ex.: MARGOT_PROXIMITY_V2=off para desligar).
 * Com 'testers', um par usa a v2 se pelo menos um dos dois for tester.
 *
 * 'presence' (builds novas): quem está parado continua visível sem GPS enquanto o telemóvel
 * confirmar (até 'presence_max_ttl' segundos desde a última confirmação). 'off' | 'testers' | 'all'.
 * Variável de ambiente MARGOT_PRESENCE tem prioridade (ex.: MARGOT_PRESENCE=off).
 */
return [
    'v2' => 'testers',
    'presence' => 'all',
    // Sem confirmação (app viva de 10 em 10 min, ou resposta à notificação silenciosa do
    // iPhone, pedida ao fim de 5 min), a pessoa deixa de aparecer ao fim de 45 min.
    'presence_max_ttl' => 2700,
    // "Casa": invisível em casa por omissão. 'off' | 'testers' | 'all'.
    // Variável de ambiente MARGOT_HOME tem prioridade (ex.: MARGOT_HOME=off).
    'home' => 'testers',
    // Mensagens sugeridas no mini menu, para quem escreve. 'off' | 'testers' | 'all'.
    // Variável de ambiente MARGOT_SUGGESTIONS tem prioridade (ex.: MARGOT_SUGGESTIONS=off).
    'suggestions' => 'testers',
    'testers' => [
        'bcad0cb1-9cec-11f1-9863-42010a840002',
        '2eca97ae-a46c-11f1-9863-42010a840002',
        '3ccf53b0-a46f-11f1-9863-42010a840002',
        'd737e08e-b2c1-11f1-9863-42010a840002',
        '15c51c61-9e21-11f1-9863-42010a840002',
        '65e19244-a603-11f1-9863-42010a840002',
        'eed882c1-aaad-11f1-9863-42010a840002',
        '2d6aab13-c3ee-11f1-9863-42010a840002',
        'f5b7be94-a46e-11f1-9863-42010a840002', // Mariana Carvalho
    ],
];
