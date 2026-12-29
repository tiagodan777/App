<?php
declare(strict_types=1);

namespace App\CMS;

/*
 * As frases das mensagens sugeridas (ver MessageSuggestions). Para mudar, tirar ou juntar uma, basta mexer aqui.
 *
 * - Cada frase é um par [português, inglês], com 60 caracteres no máximo.
 * - A pergunta vem a seguir a "Vi que gostas de …" e tem de servir para todos os gostos do tema.
 * - Sem palavras com género: não sabemos como a pessoa quer ser tratada.
 * - Não perguntar onde nem com que rotina a pessoa anda; pedir uma recomendação de um sítio está bem.
 */
final class MessageSuggestionPhrases {
    // tema => [gostos conhecidos [pt, en, outras formas…], perguntas [pt, en]]
    public const THEMES = [
        'cinema' => [
            [['cinema', 'films', 'film'], ['filmes', 'movies', 'movie'], ['documentários', 'documentaries']],
            [
                ['Qual foi o último filme que te prendeu mesmo?', 'What was the last film that really hooked you?'],
                ['Que filme recomendas sempre a toda a gente?', 'Which film do you recommend to everyone?'],
                ['Se fosse para ver um filme hoje, qual escolhias?', 'If you had to watch one film tonight, what would it be?'],
                ['Que filme já viste vezes sem conta?', 'Which film have you seen over and over?'],
                ['Sala de cinema ou sofá e manta?', 'Cinema or sofa and a blanket?'],
                ['Que filme toda a gente adora menos tu?', 'Which film does everyone love except you?'],
                ['Há algum filme que te faça sempre chorar?', 'Is there a film that always makes you cry?'],
            ],
        ],
        'series' => [
            [['séries', 'series', 'tv shows', 'tv series'], ['Netflix', 'Netflix'], ['HBO', 'HBO'], ['anime', 'anime']],
            [
                ['O que andas a ver agora?', 'What are you watching at the moment?'],
                ['Que série vale mesmo a pena começar hoje?', 'Which show is really worth starting today?'],
                ['Qual viste de seguida sem conseguir parar?', 'Which one did you binge without stopping?'],
                ['Que série já viste mais do que uma vez?', 'Which show have you watched more than once?'],
                ['Que final te deixou sem palavras?', 'Which ending left you speechless?'],
                ['Um episódio por dia ou tudo de seguida?', 'One episode a day or all of it at once?'],
                ['Com que personagem te identificas mais?', 'Which character do you relate to the most?'],
            ],
        ],
        'musica' => [
            [['música', 'music'], ['rock', 'rock'], ['jazz', 'jazz'], ['hip hop', 'hip hop'], ['rap', 'rap'],
                ['fado', 'fado'], ['pop', 'pop'], ['techno', 'techno'], ['música eletrónica', 'electronic music'],
                ['k-pop', 'K-pop', 'kpop']],
            [
                ['O que andas a ouvir em repetição?', 'What have you had on repeat lately?'],
                ['Que música punhas a tocar agora?', 'Which song would you play right now?'],
                ['Que artista toda a gente devia ouvir?', 'Which artist should everyone hear?'],
                ['Qual foi a última música que descobriste?', 'What’s the last song you discovered?'],
                ['Que música te põe logo de bom humor?', 'Which song instantly cheers you up?'],
                ['Que álbum ouves do princípio ao fim?', 'Which album do you play from start to finish?'],
                ['Que letra sabes toda de cor?', 'Which lyrics do you know by heart?'],
            ],
        ],
        'concertos' => [
            [['concertos', 'concerts', 'live music'], ['festivais', 'festivals'], ['festivais de música', 'music festivals']],
            [
                ['Qual foi o melhor concerto a que já foste?', 'What’s the best gig you’ve ever been to?'],
                ['Que concerto não queres perder?', 'Which gig do you not want to miss?'],
                ['Que artista ainda te falta ver ao vivo?', 'Which artist do you still need to see live?'],
                ['Lá à frente ou cá atrás, com espaço?', 'Right at the front or at the back with some space?'],
                ['Qual foi o primeiro concerto a que foste?', 'What was the first gig you went to?'],
                ['Que concerto te surpreendeu mais?', 'Which gig surprised you the most?'],
            ],
        ],
        'instrumentos' => [
            [['guitarra', 'guitar'], ['piano', 'piano'], ['violino', 'violin'], ['cantar', 'singing'], ['bateria', 'drums'],
                ['karaoke', 'karaoke'], ['tocar guitarra', 'playing the guitar'], ['tocar piano', 'playing the piano']],
            [
                ['Como é que começou?', 'How did it start?'],
                ['Que música te dá mais gozo?', 'Which song do you enjoy the most?'],
                ['Com que música abrias um concerto?', 'Which song would you open a show with?'],
                ['Que música gostavas de aprender a seguir?', 'Which song would you like to learn next?'],
                ['Já atuaste à frente de público?', 'Have you ever performed for an audience?'],
                ['Quem é a tua maior inspiração?', 'Who’s your biggest inspiration?'],
            ],
        ],
        'danca' => [
            [['dança', 'dance'], ['dançar', 'dancing'], ['salsa', 'salsa'], ['kizomba', 'kizomba'], ['bachata', 'bachata'],
                ['ballet', 'ballet'], ['zumba', 'zumba']],
            [
                ['Que música te põe logo a dançar?', 'Which song gets you dancing straight away?'],
                ['Há quanto tempo danças?', 'How long have you been dancing?'],
                ['Onde é que se dança bem por aqui?', 'Where’s good for dancing around here?'],
                ['Que estilo ainda queres aprender?', 'Which style do you still want to learn?'],
                ['Ensinavas uns passos a quem não sabe nada?', 'Would you teach a beginner a few steps?'],
                ['Danças em público ou só na cozinha?', 'Do you dance in public or only in the kitchen?'],
            ],
        ],
        'futebol' => [
            [['futebol', 'football', 'soccer'], ['futsal', 'futsal']],
            [
                ['Jogas ou preferes ver?', 'Do you play or prefer watching?'],
                ['Qual é a tua equipa?', 'Who do you support?'],
                ['Em que posição jogas?', 'What position do you play?'],
                ['Qual foi o melhor jogo que já viste?', 'What’s the best match you’ve ever seen?'],
                ['Bancada, café ou sofá?', 'In the stands, at a bar or on the sofa?'],
                ['Quem é, para ti, o nome maior de sempre?', 'Who’s the greatest of all time for you?'],
            ],
        ],
        'equipa' => [
            [['basquetebol', 'basketball', 'basket'], ['voleibol', 'volleyball', 'vólei'], ['andebol', 'handball'],
                ['râguebi', 'rugby']],
            [
                ['Jogas ou preferes ver?', 'Do you play or prefer watching?'],
                ['Em que posição jogas?', 'What position do you play?'],
                ['Como é que entraste nisso?', 'How did you get into it?'],
                ['Qual foi o jogo que nunca esqueceste?', 'Which game have you never forgotten?'],
                ['O que é melhor, ganhar ou o convívio no fim?', 'What’s better, winning or hanging out afterwards?'],
                ['Quem é que mais gostas de ver jogar?', 'Who do you love watching play?'],
            ],
        ],
        'raquetes' => [
            [['padel', 'padel'], ['ténis', 'tennis'], ['badminton', 'badminton'], ['squash', 'squash'],
                ['ténis de mesa', 'table tennis', 'ping pong', 'pingue-pongue']],
            [
                ['Jogas há muito tempo?', 'Have you been playing for long?'],
                ['Alinhavas num jogo um dia destes?', 'Would you be up for a game sometime?'],
                ['És mais de atacar ou de defender?', 'Do you prefer attacking or defending?'],
                ['Qual é a tua melhor pancada?', 'What’s your best shot?'],
                ['Jogas a sério ou é mais para rir?', 'Do you play to win or just for laughs?'],
                ['O que te fez pegar numa raquete?', 'What got you into it?'],
            ],
        ],
        'ondas' => [
            [['surf', 'surfing'], ['bodyboard', 'bodyboarding'], ['kitesurf', 'kitesurfing'], ['windsurf', 'windsurfing']],
            [
                ['Vais mesmo com água fria?', 'Do you go in even when it’s cold?'],
                ['Como foi a primeira vez numa prancha?', 'What was your first time on a board like?'],
                ['Onde apanhaste as melhores ondas até hoje?', 'Where did you catch your best waves so far?'],
                ['Que dica davas a quem nunca experimentou?', 'Any tips for someone who’s never tried?'],
                ['Acordavas de madrugada por um mar perfeito?', 'Would you get up at dawn for a perfect sea?'],
                ['Que praia do mundo sonhas experimentar?', 'Which beach in the world do you dream of trying?'],
            ],
        ],
        'natacao' => [
            [['natação', 'swimming'], ['nadar', 'swimming'], ['mergulho', 'diving', 'scuba diving']],
            [
                ['Mar ou piscina?', 'Sea or pool?'],
                ['Vais mesmo com água fria?', 'Do you go in even when it’s cold?'],
                ['Aprendeste cedo ou já mais tarde?', 'Did you learn early or later on?'],
                ['Qual foi a água mais bonita onde já entraste?', 'What’s the most beautiful water you’ve been in?'],
                ['Entras devagar ou de uma vez?', 'Do you ease in or jump straight in?'],
                ['É para relaxar ou para treinar a sério?', 'Is it to relax or for serious training?'],
            ],
        ],
        'corrida' => [
            [['correr', 'running'], ['corrida', 'running'], ['maratonas', 'marathons'], ['trail running', 'trail running']],
            [
                ['De manhã cedo ou ao fim do dia?', 'Early morning or end of the day?'],
                ['Andas a preparar alguma prova?', 'Are you training for anything?'],
                ['Com música ou em silêncio?', 'With music or in silence?'],
                ['Em que pensas quando as pernas já não querem?', 'What do you think about when your legs give up?'],
                ['Que prova te marcou mais?', 'Which race has stayed with you the most?'],
                ['O que dizias a quem começa amanhã?', 'What would you tell someone starting tomorrow?'],
            ],
        ],
        'bicicleta' => [
            [['ciclismo', 'cycling'], ['bicicleta', 'cycling', 'bike'], ['BTT', 'mountain biking'],
                ['andar de bicicleta', 'riding my bike', 'riding a bike']],
            [
                ['Estrada ou terra?', 'Road or trail?'],
                ['Qual foi a volta mais longa que já deste?', 'What’s the longest ride you’ve done?'],
                ['Subidas ou descidas?', 'Uphill or downhill?'],
                ['Preferes ir em grupo ou a solo?', 'Do you prefer riding in a group or solo?'],
                ['Qual foi o passeio mais bonito até hoje?', 'What’s the prettiest ride you’ve done?'],
                ['Que percurso sonhas fazer um dia?', 'Which route do you dream of doing one day?'],
            ],
        ],
        'ginasio' => [
            [['ginásio', 'the gym', 'gym'], ['fitness', 'fitness'], ['musculação', 'weight training'], ['crossfit', 'crossfit'],
                ['treinar', 'working out', 'workout'], ['calistenia', 'calisthenics']],
            [
                ['Preferes treinar de manhã ou ao fim do dia?', 'Do you prefer training in the morning or evening?'],
                ['O que te fez começar?', 'What got you started?'],
                ['Que treino nunca saltas?', 'Which session do you never skip?'],
                ['Que música não pode faltar no treino?', 'Which song is a must for your workout?'],
                ['O que te dá força nos dias sem vontade?', 'What keeps you going on lazy days?'],
                ['Que exercício detestas mas fazes na mesma?', 'Which exercise do you hate but do anyway?'],
            ],
        ],
        'bemestar' => [
            [['yoga', 'yoga', 'ioga'], ['pilates', 'pilates'], ['meditação', 'meditation'], ['mindfulness', 'mindfulness']],
            [
                ['O que te fez começar?', 'What got you started?'],
                ['Que diferença notas no teu dia?', 'What difference does it make to your day?'],
                ['Em casa ou em grupo?', 'At home or in a group?'],
                ['Que conselho davas a quem nunca experimentou?', 'Any advice for someone who’s never tried?'],
                ['Foi amor à primeira aula ou foi aos poucos?', 'Did you love it straight away or did it take time?'],
                ['Com música ou em silêncio?', 'With music or in silence?'],
            ],
        ],
        'desporto' => [
            [['desporto', 'sport', 'sports'], ['escalada', 'climbing'], ['artes marciais', 'martial arts'], ['boxe', 'boxing'],
                ['skate', 'skating'], ['judo', 'judo'], ['karaté', 'karate'], ['jiu-jitsu', 'jiu-jitsu'], ['golfe', 'golf'],
                ['patinagem', 'roller skating', 'ice skating']],
            [
                ['O que te fez começar?', 'What got you started?'],
                ['Praticas há muito tempo?', 'Have you been at it for long?'],
                ['O que recomendas a quem quer começar?', 'What would you tell someone who wants to start?'],
                ['Qual foi o teu momento de maior orgulho?', 'What’s your proudest moment?'],
                ['O que é mais difícil do que parece?', 'What’s harder than it looks?'],
                ['É para competir ou para descomprimir?', 'Is it to compete or to unwind?'],
            ],
        ],
        'neve' => [
            [['neve', 'the snow', 'snow'], ['esqui', 'skiing', 'ski'], ['snowboard', 'snowboarding']],
            [
                ['Qual foi a melhor descida até hoje?', 'What’s your best run so far?'],
                ['Quantas quedas até apanhares o jeito?', 'How many falls before you got the hang of it?'],
                ['Que montanha ainda te falta conhecer?', 'Which mountain is still on your list?'],
                ['O que é melhor, a pista ou o chocolate quente?', 'What’s better, the slopes or the hot chocolate?'],
                ['Preferes ir com amigos ou em família?', 'Do you prefer going with friends or family?'],
                ['Lembras-te da primeira vez?', 'Do you remember your first time?'],
            ],
        ],
        'motores' => [
            [['carros', 'cars'], ['motas', 'motorbikes', 'motorcycles', 'motos'], ['Fórmula 1', 'Formula 1', 'F1'],
                ['MotoGP', 'MotoGP'], ['ralis', 'rallying', 'rally'], ['karting', 'karting']],
            [
                ['Qual é a tua máquina de sonho?', 'What’s your dream machine?'],
                ['De onde vem essa paixão?', 'Where does that passion come from?'],
                ['Preferes conduzir ou ver corridas?', 'Do you prefer driving or watching races?'],
                ['Que estrada gostavas de fazer um dia?', 'Which road would you love to drive one day?'],
                ['Um clássico ou o último modelo?', 'A classic or the latest model?'],
                ['Quem é a tua referência nas pistas?', 'Who’s your favourite on the track?'],
            ],
        ],
        'natureza' => [
            [['natureza', 'nature'], ['caminhadas', 'hiking'], ['trilhos', 'trails'], ['montanha', 'mountains'],
                ['campismo', 'camping'], ['ar livre', 'the outdoors', 'outdoors']],
            [
                ['Qual foi o sítio mais bonito onde já foste?', 'What’s the most beautiful place you’ve been to?'],
                ['Que passeio recomendas aqui perto?', 'Which walk do you recommend nearby?'],
                ['Já te cruzaste com algum animal inesperado?', 'Ever come across an unexpected animal?'],
                ['Tenda ou cama a sério no fim do dia?', 'Tent or a proper bed at the end of the day?'],
                ['Nascer ou pôr do sol?', 'Sunrise or sunset?'],
                ['O que levas sempre na mochila?', 'What’s always in your backpack?'],
            ],
        ],
        'plantas' => [
            [['plantas', 'plants'], ['jardinagem', 'gardening'], ['flores', 'flowers']],
            [
                ['De que planta tens mais orgulho?', 'Which plant are you proudest of?'],
                ['Tens jeito ou vais aprendendo com os erros?', 'Green fingers or learning from your mistakes?'],
                ['Falas com as tuas plantas?', 'Do you talk to your plants?'],
                ['Que planta aguenta quem se esquece de regar?', 'Which plant survives someone who forgets to water it?'],
                ['Varanda, quintal ou vasos pela casa toda?', 'Balcony, garden or pots all over the house?'],
                ['Qual foi a primeira que levaste para casa?', 'What was the first one you took home?'],
            ],
        ],
        'praia' => [
            [['praia', 'the beach', 'beach'], ['ver o mar', 'the sea', 'mar', 'sea', 'ocean', 'oceano']],
            [
                ['Qual é a praia mais bonita que conheces?', 'What’s the most beautiful beach you know?'],
                ['És mais de verão ou de praia no inverno?', 'Summer days or the beach in winter?'],
                ['Mergulho logo à chegada ou só com calor?', 'Straight into the water or only once you’re hot?'],
                ['O que nunca falta no teu saco de praia?', 'What’s never missing from your beach bag?'],
                ['Bola de Berlim: com ou sem creme?', 'Bola de Berlim: with or without cream?'],
                ['Areal animado ou praia deserta?', 'Lively beach or an empty one?'],
            ],
        ],
        'pordosol' => [
            [['pôr do sol', 'sunsets', 'sunset'], ['nascer do sol', 'sunrises', 'sunrise']],
            [
                ['Qual foi o mais bonito que já viste?', 'What’s the most beautiful one you’ve seen?'],
                ['Qual é o melhor sítio para o ver?', 'Where’s the best place to watch it?'],
                ['Ficas até ao fim ou só até à fotografia?', 'Do you stay till the end or just for the photo?'],
                ['No mar ou na montanha?', 'By the sea or in the mountains?'],
                ['Com música ou em silêncio?', 'With music or in silence?'],
                ['Que companhia combina melhor?', 'Who’s the best company for it?'],
            ],
        ],
        'viagens' => [
            [['viajar', 'travelling', 'traveling'], ['viagens', 'travel'], ['road trips', 'road trips']],
            [
                ['Qual foi a viagem que mais te marcou?', 'Which trip has stayed with you the most?'],
                ['Qual é o próximo destino?', 'Where are you off to next?'],
                ['A que sítio voltavas já amanhã?', 'Where would you go back to tomorrow?'],
                ['Planeias tudo ou vais à descoberta?', 'Do you plan everything or just go?'],
                ['O que nunca falta na tua mala?', 'What’s never missing from your suitcase?'],
                ['O que comeste de melhor em viagem?', 'What’s the best thing you’ve eaten on a trip?'],
                ['Que destino merecia ser mais conhecido?', 'Which place deserves to be better known?'],
            ],
        ],
        'cozinha' => [
            [['cozinhar', 'cooking'], ['culinária', 'cooking'], ['pastelaria', 'baking']],
            [
                ['O que é que te sai sempre bem?', 'What do you always get right?'],
                ['O que fazias para impressionar alguém?', 'What would you make to impress someone?'],
                ['Segues a receita ou vais inventando?', 'Do you follow the recipe or make it up?'],
                ['Qual foi o teu maior desastre na cozinha?', 'What’s your biggest kitchen disaster?'],
                ['Que receita de família guardas?', 'Which family recipe do you treasure?'],
                ['O que gostavas de aprender a fazer?', 'What would you like to learn to make?'],
            ],
        ],
        'comida' => [
            [['comida', 'food', 'foodie'], ['restaurantes', 'restaurants'], ['gastronomia', 'gastronomy'], ['comer', 'eating'],
                ['sushi', 'sushi'], ['pizza', 'pizza'], ['brunch', 'brunch'], ['petiscos', 'tapas']],
            [
                ['Que sítio recomendas por aqui?', 'Which place do you recommend around here?'],
                ['Qual foi a última descoberta que valeu a pena?', 'What’s the last good find you made?'],
                ['Pedes sempre o mesmo ou gostas de variar?', 'Do you have a usual or do you like to mix it up?'],
                ['O que é que não comes de maneira nenhuma?', 'What would you never eat?'],
                ['Como era a tua refeição perfeita?', 'What would your perfect meal be?'],
                ['O que pedias se fosse hoje?', 'What would you order today?'],
            ],
        ],
        'cafe' => [
            [['café', 'coffee'], ['chá', 'tea']],
            [
                ['Quantos por dia?', 'How many a day?'],
                ['Com ou sem açúcar?', 'With or without sugar?'],
                ['Em casa ou na esplanada?', 'At home or sitting outside somewhere?'],
                ['Consegues começar o dia sem isso?', 'Can you start the day without it?'],
                ['O que é que acompanha melhor?', 'What goes best with it?'],
                ['Que sítio recomendas por aqui?', 'Which place do you recommend around here?'],
            ],
        ],
        'vinho' => [
            [['vinho', 'wine'], ['cerveja', 'beer'], ['cocktails', 'cocktails']],
            [
                ['Que sítio recomendas por aqui?', 'Which place do you recommend around here?'],
                ['Qual foi a última descoberta que valeu a pena?', 'What’s the last good find you made?'],
                ['O que pedes quando não sabes o que pedir?', 'What do you order when you can’t decide?'],
                ['Que petisco combina melhor?', 'Which snack goes best with it?'],
                ['O que recomendas a quem não percebe nada?', 'What do you recommend to a complete beginner?'],
                ['Preferes experimentar ou ir pelo seguro?', 'Do you like trying new ones or playing it safe?'],
            ],
        ],
        'leitura' => [
            [['ler', 'reading'], ['leitura', 'reading'], ['livros', 'books'], ['literatura', 'literature'], ['poesia', 'poetry'],
                ['banda desenhada', 'comics'], ['manga', 'manga']],
            [
                ['O que andas a ler agora?', 'What are you reading at the moment?'],
                ['Que livro ofereces sempre?', 'Which book do you always give as a gift?'],
                ['Que livro não conseguiste largar?', 'Which book could you not put down?'],
                ['Em papel ou no ecrã?', 'Paper or screen?'],
                ['Que livro te mudou a maneira de pensar?', 'Which book changed the way you think?'],
                ['Que história gostavas de ver em filme?', 'Which story would you love to see as a film?'],
                ['Um de cada vez ou vários ao mesmo tempo?', 'One at a time or several at once?'],
            ],
        ],
        'escrita' => [
            [['escrever', 'writing'], ['escrita', 'writing']],
            [
                ['Sobre o que gostas mais de escrever?', 'What do you like writing about most?'],
                ['Escreves para ti ou mostras a alguém?', 'Do you write for yourself or show people?'],
                ['À mão ou no computador?', 'By hand or on the computer?'],
                ['A que horas é que as palavras saem melhor?', 'What time of day do the words flow best?'],
                ['O que te inspira a começar?', 'What inspires you to start?'],
                ['Tens algum texto que te dê orgulho?', 'Is there a piece you’re proud of?'],
            ],
        ],
        'podcasts' => [
            [['podcasts', 'podcasts']],
            [
                ['Que episódio recomendas para começar?', 'Which episode should I start with?'],
                ['Preferes rir, aprender ou ouvir histórias?', 'Do you prefer laughing, learning or stories?'],
                ['Qual é o que nunca falhas?', 'Which one do you never miss?'],
                ['Se tivesses um, era sobre o quê?', 'If you had your own, what would it be about?'],
                ['Qual foi o último que te deixou a pensar?', 'Which was the last one that made you think?'],
                ['Quem gostavas de ouvir numa entrevista?', 'Who would you love to hear interviewed?'],
            ],
        ],
        'jogos' => [
            [['videojogos', 'video games', 'videogames', 'gaming'], ['PlayStation', 'PlayStation'], ['Xbox', 'Xbox'],
                ['Nintendo', 'Nintendo']],
            [
                ['O que andas a jogar?', 'What are you playing at the moment?'],
                ['Qual foi o jogo que mais te marcou?', 'Which game has stayed with you the most?'],
                ['Jogas mais a solo ou com amigos?', 'Do you play solo or with friends?'],
                ['Qual foi o primeiro jogo que adoraste?', 'What was the first game you loved?'],
                ['Que jogo já recomeçaste mais vezes?', 'Which game have you restarted the most?'],
                ['É para competir ou só para relaxar?', 'Is it to compete or just to relax?'],
            ],
        ],
        'tabuleiro' => [
            [['jogos de tabuleiro', 'board games'], ['xadrez', 'chess'], ['cartas', 'card games']],
            [
                ['Alinhavas numa partida um dia destes?', 'Would you be up for a game sometime?'],
                ['Quem te ensinou a jogar?', 'Who taught you to play?'],
                ['Jogas para ganhar ou pela companhia?', 'Do you play to win or for the company?'],
                ['Lidas bem com a derrota?', 'Are you a good loser?'],
                ['Fazes planos ou vais por instinto?', 'Do you plan ahead or go on instinct?'],
                ['Qual foi a partida mais renhida até hoje?', 'What’s the closest game you’ve ever had?'],
            ],
        ],
        'fotografia' => [
            [['fotografia', 'photography'], ['fotos', 'photography']],
            [
                ['O que gostas mais de fotografar?', 'What do you most like to photograph?'],
                ['Qual é a fotografia de que mais te orgulhas?', 'Which photo are you proudest of?'],
                ['Telemóvel ou câmara?', 'Phone or camera?'],
                ['Qual foi a última que tiraste?', 'What’s the last one you took?'],
                ['A cores ou a preto e branco?', 'Colour or black and white?'],
                ['Pessoas ou paisagens?', 'People or landscapes?'],
            ],
        ],
        'arte' => [
            [['arte', 'art'], ['desenho', 'drawing'], ['desenhar', 'drawing'], ['pintura', 'painting'], ['pintar', 'painting'],
                ['cerâmica', 'ceramics'], ['escultura', 'sculpture'], ['design', 'design'], ['arquitetura', 'architecture']],
            [
                ['O que é que te inspira mais?', 'What inspires you the most?'],
                ['Como é que isso começou?', 'How did that start?'],
                ['O que viste ultimamente que valeu a pena?', 'What have you seen lately that was worth it?'],
                ['Andas a criar alguma coisa?', 'Are you creating anything at the moment?'],
                ['Que nome admiras mais nessa área?', 'Who do you admire the most in that field?'],
                ['O que punhas na parede da sala?', 'What would you hang on your living room wall?'],
            ],
        ],
        'manuais' => [
            [['artesanato', 'crafts'], ['costura', 'sewing'], ['croché', 'crochet'], ['tricô', 'knitting', 'tricot'],
                ['bricolagem', 'DIY']],
            [
                ['O que andas a fazer agora?', 'What are you making at the moment?'],
                ['Quem te ensinou?', 'Who taught you?'],
                ['Fazes para ti ou para oferecer?', 'Do you make things for yourself or as gifts?'],
                ['Que projeto te deu mais luta?', 'Which project gave you the most trouble?'],
                ['Com uma série de fundo ou em silêncio?', 'With a show on or in silence?'],
                ['Por onde começava alguém sem jeito nenhum?', 'Where should someone with no talent start?'],
            ],
        ],
        'espetaculos' => [
            [['teatro', 'theatre', 'theater'], ['museus', 'museums'], ['exposições', 'exhibitions'], ['ópera', 'opera'],
                ['stand-up', 'stand-up comedy'], ['comédia', 'comedy']],
            [
                ['O que viste ultimamente que valeu a pena?', 'What have you seen lately that was worth it?'],
                ['O que vale a pena ver por aqui?', 'What’s worth seeing around here?'],
                ['Preferes ir com companhia ou a solo?', 'Do you prefer going with someone or solo?'],
                ['O que te marcou mais até hoje?', 'What has stayed with you the most?'],
                ['O que ainda te falta ver?', 'What’s still on your list?'],
                ['Vais por impulso ou planeias com tempo?', 'Do you go on impulse or plan ahead?'],
            ],
        ],
        'moda' => [
            [['moda', 'fashion'], ['roupa', 'clothes'], ['compras', 'shopping']],
            [
                ['Onde encontras as melhores peças?', 'Where do you find the best pieces?'],
                ['Qual é a peça que nunca largas?', 'What’s the one piece you never give up?'],
                ['Mais conforto ou mais estilo?', 'Comfort or style?'],
                ['É por impulso ou pensas uma semana?', 'On impulse or after thinking for a week?'],
                ['Loja, segunda mão ou online?', 'Shops, second hand or online?'],
                ['Qual foi o teu maior achado?', 'What’s your best find ever?'],
            ],
        ],
        'maquilhagem' => [
            [['maquilhagem', 'makeup']],
            [
                ['Que produto nunca te falta?', 'Which product do you never run out of?'],
                ['Mais discreto ou mais arrojado?', 'Subtle or bold?'],
                ['Com quem aprendeste?', 'Who did you learn from?'],
                ['Que dica mudou tudo para ti?', 'Which tip changed everything for you?'],
                ['Também maquilhas outras pessoas?', 'Do you do other people’s makeup too?'],
                ['Cinco minutos ou uma hora?', 'Five minutes or an hour?'],
            ],
        ],
        'caes' => [
            [['cães', 'dogs', 'dog']],
            [
                ['Tens algum? Como se chama?', 'Do you have one? What’s their name?'],
                ['Qual é a raça que te derrete?', 'Which breed melts your heart?'],
                ['Grandes, pequenos ou todos?', 'Big, small or all of them?'],
                ['Passeio à chuva: sim ou não?', 'Walks in the rain: yes or no?'],
                ['O que é que têm que as pessoas não têm?', 'What do they have that people don’t?'],
                ['Podem dormir na cama ou nem pensar?', 'Allowed on the bed or no way?'],
            ],
        ],
        'gatos' => [
            [['gatos', 'cats', 'cat']],
            [
                ['Tens algum? Como se chama?', 'Do you have one? What’s their name?'],
                ['Quem manda numa casa com gatos?', 'Who’s in charge in a house with cats?'],
                ['De colo ou mais independentes?', 'Lap cats or independent ones?'],
                ['Que nome davas ao próximo?', 'What would you call the next one?'],
                ['Qual é a mania mais estranha que já viste num?', 'What’s the strangest habit you’ve seen in one?'],
                ['Podem dormir na cama ou nem pensar?', 'Allowed on the bed or no way?'],
            ],
        ],
        'cavalos' => [
            [['cavalos', 'horses'], ['equitação', 'horse riding']],
            [
                ['Montas há muito tempo?', 'Have you been riding for long?'],
                ['Lembras-te da primeira vez que montaste?', 'Do you remember the first time you rode?'],
                ['Passeio no campo ou picadeiro?', 'Countryside or riding school?'],
                ['O que é que os cavalos te ensinaram?', 'What have horses taught you?'],
                ['Há algum cavalo especial para ti?', 'Is there a special horse in your life?'],
                ['O que dizias a quem tem medo?', 'What would you tell someone who’s scared?'],
            ],
        ],
        'animais' => [
            [['animais', 'animals'], ['animais de estimação', 'pets']],
            [
                ['Tens algum? Como se chama?', 'Do you have one? What’s their name?'],
                ['Qual é o teu preferido?', 'Which one is your favourite?'],
                ['Que animal gostavas de ver em liberdade?', 'Which animal would you love to see in the wild?'],
                ['Cão, gato ou algo mais original?', 'Dog, cat or something more unusual?'],
                ['Se fosses um, qual eras?', 'If you were one, which would you be?'],
                ['Qual é a tua história mais engraçada com um?', 'What’s your funniest story with one?'],
            ],
        ],
        'tecnologia' => [
            [['tecnologia', 'technology', 'tech'], ['programação', 'programming', 'coding'], ['ciência', 'science'],
                ['robótica', 'robotics'], ['informática', 'computing', 'computers', 'computadores'],
                ['inteligência artificial', 'artificial intelligence', 'IA', 'AI']],
            [
                ['Andas a construir alguma coisa?', 'Are you building anything at the moment?'],
                ['O que te deixou de boca aberta ultimamente?', 'What has amazed you lately?'],
                ['Como é que entraste nesse mundo?', 'How did you get into that world?'],
                ['Que invenção mudou mais a tua vida?', 'Which invention changed your life the most?'],
                ['O que gostavas que já existisse?', 'What do you wish already existed?'],
                ['O que achas que vem a seguir?', 'What do you think comes next?'],
            ],
        ],
        'astronomia' => [
            [['astronomia', 'astronomy'], ['estrelas', 'stargazing', 'stars']],
            [
                ['Já viste uma chuva de estrelas?', 'Have you ever seen a meteor shower?'],
                ['Achas que há vida lá fora?', 'Do you think there’s life out there?'],
                ['Ias ao espaço se pudesses?', 'Would you go to space if you could?'],
                ['Onde é que o céu se vê melhor?', 'Where’s the best place to see the sky?'],
                ['Qual é o teu planeta preferido?', 'What’s your favourite planet?'],
                ['Como é que começou esse interesse?', 'How did you get into it?'],
            ],
        ],
        'historia' => [
            [['história', 'history']],
            [
                ['Em que época gostavas de ter vivido?', 'Which era would you like to have lived in?'],
                ['Que figura histórica convidavas para jantar?', 'Which historical figure would you invite to dinner?'],
                ['Que lugar histórico te marcou mais?', 'Which historic place has stayed with you?'],
                ['O que te fez gostar do tema?', 'What got you into it?'],
                ['Que livro ou série recomendas?', 'Which book or series do you recommend?'],
                ['Que episódio merecia ser mais conhecido?', 'Which event deserves to be better known?'],
            ],
        ],
        'mente' => [
            [['psicologia', 'psychology'], ['filosofia', 'philosophy']],
            [
                ['O que te despertou a curiosidade?', 'What sparked your curiosity?'],
                ['Que ideia mudou a tua forma de ver as coisas?', 'Which idea changed how you see things?'],
                ['Que livro recomendas para começar?', 'Which book do you recommend to start with?'],
                ['Que pergunta ainda não te larga?', 'Which question won’t leave you alone?'],
                ['Usas isso no dia a dia?', 'Do you use it day to day?'],
                ['O que é que quase toda a gente percebe mal?', 'What do most people get wrong about it?'],
            ],
        ],
        'linguas' => [
            [['línguas', 'languages', 'idiomas'], ['aprender línguas', 'learning languages']],
            [
                ['Quantas falas?', 'How many do you speak?'],
                ['Qual andas a aprender?', 'Which one are you learning?'],
                ['Qual é a mais bonita de ouvir?', 'Which one sounds the most beautiful?'],
                ['Qual é a tua palavra preferida?', 'What’s your favourite word?'],
                ['Qual te parece a mais difícil?', 'Which one seems the hardest to you?'],
                ['Se soubesses mais uma amanhã, qual era?', 'If you could speak one more tomorrow, which one?'],
            ],
        ],
        'voluntariado' => [
            [['voluntariado', 'volunteering']],
            [
                ['Como é que começou?', 'How did it start?'],
                ['Que causa te toca mais?', 'Which cause is closest to your heart?'],
                ['O que é que recebes em troca?', 'What do you get out of it?'],
                ['O que surpreende quem vai pela primeira vez?', 'What surprises first-timers?'],
                ['Que momento te ficou na memória?', 'Which moment has stayed with you?'],
                ['Como é que alguém pode ajudar?', 'How can someone help?'],
            ],
        ],
        'companhia' => [
            [['estar com amigos', 'time with friends', 'amigos', 'friends', 'amizade'],
                ['estar em família', 'time with family', 'família', 'family']],
            [
                ['Qual é o vosso programa preferido?', 'What’s your favourite thing to do together?'],
                ['O que nunca falta quando se juntam?', 'What’s never missing when you get together?'],
                ['Mesa cheia ou grupo pequeno?', 'Full table or small group?'],
                ['Quem é que organiza tudo?', 'Who organises everything?'],
                ['Jantar em casa ou sair?', 'Dinner in or going out?'],
                ['Quem é que vos faz rir mais?', 'Who makes everyone laugh the most?'],
            ],
        ],
        'descanso' => [
            [['dormir', 'sleep', 'sleeping'], ['relaxar', 'relaxing'], ['sestas', 'naps']],
            [
                ['Sesta ou dormir até tarde?', 'Nap or lie-in?'],
                ['Quantos alarmes pões de manhã?', 'How many alarms do you set?'],
                ['Como é o teu domingo perfeito?', 'What’s your perfect Sunday?'],
                ['Funcionas melhor de manhã ou à noite?', 'Are you at your best in the morning or at night?'],
                ['O que fazes para desligar da semana?', 'How do you switch off from the week?'],
                ['Sofá, cama ou rede?', 'Sofa, bed or hammock?'],
            ],
        ],
        'noite' => [
            [['festas', 'parties', 'party'], ['vida noturna', 'nightlife'], ['sair à noite', 'nights out'],
                ['sair com amigos', 'going out with friends'], ['discotecas', 'clubbing', 'discoteca']],
            [
                ['Qual é o melhor sítio para sair por aqui?', 'What’s the best place to go out around here?'],
                ['Que música te leva logo para a pista?', 'Which song gets you straight on the dance floor?'],
                ['Dançar até fechar ou conversa à mesa?', 'Dancing till closing or chatting at a table?'],
                ['Noite planeada ou de improviso?', 'Planned night or a spontaneous one?'],
                ['Qual foi a noite mais inesperada que tiveste?', 'What’s the most unexpected night you’ve had?'],
                ['O que faz uma noite ser mesmo boa?', 'What makes a night really good?'],
            ],
        ],
    ];

    // {x} é o gosto. "de {x}" funciona com nomes e com verbos ("de padel", "de ler").
    public const OPENINGS = [
        'comum' => [
            ['Também gosto de {x}!', 'I’m into {x} too!'],
            ['Vi que também gostas de {x}!', 'I saw you’re into {x} too!'],
            ['Boa, também gostas de {x}!', 'Nice, you’re into {x} too!'],
            ['Que bom, também gosto de {x}!', 'Good to see you like {x} too!'],
        ],
        'gosto' => [
            ['Vi que gostas de {x}.', 'I saw you’re into {x}.'],
            ['Vi no teu perfil que gostas de {x}.', 'I saw on your profile that you like {x}.'],
            ['Reparei que gostas de {x}.', 'I noticed you like {x}.'],
            ['Então gostas de {x}!', 'So you’re into {x}!'],
        ],
        'descricao' => [
            ['Vi que falas de {x} na tua descrição.', 'I saw you mention {x} in your bio.'],
            ['Reparei que a tua descrição fala de {x}.', 'I noticed your bio mentions {x}.'],
        ],
        // Gosto que não conhecemos: pode pedir "do" ou "da" ("Benfica", "Serra da Estrela"), por isso nunca "de {x}".
        'comum_livre' => [
            ['Temos {x} em comum!', 'We have {x} in common!'],
            ['Também tenho {x} nos meus gostos!', 'I have {x} in my interests too!'],
            ['Vi que também tens {x} nos teus gostos!', 'I saw you have {x} in your interests too!'],
        ],
        'gosto_livre' => [
            ['Vi {x} nos teus gostos.', 'I saw {x} in your interests.'],
            ['Reparei que tens {x} nos teus gostos.', 'I noticed {x} in your interests.'],
            ['Vi que tens {x} no teu perfil.', 'I saw you have {x} on your profile.'],
        ],
    ];

    // Gosto que não conhecemos: perguntas que servem para qualquer coisa.
    public const UNKNOWN = [
        ['Como é que isso começou?', 'How did that start?'],
        ['O que é que te atrai mais nisso?', 'What draws you to it?'],
        ['Por onde começa quem não percebe nada do assunto?', 'Where should a complete beginner start?'],
        ['Já gostas disso há muito tempo?', 'Have you been into it for long?'],
        ['O que é que pouca gente sabe sobre isso?', 'What do few people know about it?'],
        ['De onde vem esse gosto?', 'Where does that come from?'],
        ['Conheces mais gente que goste?', 'Do you know other people who like it?'],
        ['Explicas-me porquê em três palavras?', 'Can you tell me why in three words?'],
    ];

    // Sem gostos nem descrição que ajudem.
    public const GENERAL = [
        ['Como está a correr o teu dia?', 'How’s your day going?'],
        ['O que te trouxe à Margot?', 'What brought you to Margot?'],
        ['Que sítio por aqui recomendas para um café?', 'Where do you recommend for a coffee around here?'],
        ['Qual foi a melhor parte da tua semana?', 'What was the best part of your week?'],
        ['Tens planos para o fim de semana?', 'Any plans for the weekend?'],
        ['Conta-me uma coisa que não esteja no teu perfil.', 'Tell me one thing that isn’t on your profile.'],
        ['Qual foi a última coisa que te fez rir?', 'What’s the last thing that made you laugh?'],
        ['És mais de manhãs ou de noites?', 'Mornings or nights?'],
        ['Que música andas a ouvir?', 'What have you been listening to?'],
        ['O que fazias hoje se tivesses o dia livre?', 'What would you do today with a free day?'],
        ['Praia, montanha ou cidade?', 'Beach, mountains or city?'],
        ['O que experimentaste de novo ultimamente?', 'What new thing have you tried lately?'],
        ['Doce ou salgado?', 'Sweet or savoury?'],
        ['O que te deixa sempre de bom humor?', 'What always puts you in a good mood?'],
        ['Qual é o teu programa preferido de domingo?', 'What’s your favourite Sunday plan?'],
        ['Que conselho davas a ti há dez anos?', 'What would you tell yourself ten years ago?'],
    ];
}
