<?php
declare(strict_types=1);

/*
 * Regras de proximidade v2 (pessoas paradas com GPS impreciso e quem viaja junto).
 * 'v2' => 'off' | 'testers' | 'all'
 * Sem deploy, a variável de ambiente MARGOT_PROXIMITY_V2 do serviço WebSocket
 * tem prioridade sobre este valor (ex.: MARGOT_PROXIMITY_V2=off para desligar).
 * Com 'testers', um par usa a v2 se pelo menos um dos dois for tester.
 */
return [
    'v2' => 'testers',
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
