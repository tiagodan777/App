<?php
declare(strict_types=1);

namespace App\CMS;

/*
 * Compara os gostos de um perfil com os de quem o visita.
 * "comum": o mesmo gosto, ignorando maiúsculas, acentos, pontuação e plural.
 * "parecido": os dois gostos pertencem ao mesmo grupo da lista abaixo.
 * Só devolve marcadores sobre os gostos do perfil; os do visitante nunca saem daqui.
 */
final class TasteAffinity {
    public const COMMON = 'comum';
    public const SIMILAR = 'parecido';

    // Uma palavra-chave pode estar em vários grupos. Expressões com várias palavras têm prioridade.
    private const GROUPS = [
        'cinema' => ['cinema', 'filmes', 'movies', 'film', 'series', 'tv shows', 'netflix', 'hbo', 'documentarios',
            'documentaries', 'anime'],
        'musica' => ['musica', 'music', 'concertos', 'concerts', 'festivais', 'festivals', 'festivais de musica',
            'guitarra', 'guitar', 'piano', 'violino', 'violin', 'cantar', 'singing', 'karaoke', 'dj', 'rock', 'jazz',
            'hip hop', 'rap', 'fado', 'pop', 'musica eletronica', 'techno', 'kpop', 'k pop'],
        'danca' => ['danca', 'dancar', 'dance', 'dancing', 'salsa', 'kizomba', 'bachata', 'ballet', 'zumba'],
        'desporto' => ['desporto', 'desportos', 'sport', 'sports', 'futebol', 'football', 'soccer', 'basquetebol',
            'basket', 'basketball', 'voleibol', 'volei', 'volleyball', 'tenis', 'tennis', 'padel', 'golfe', 'golf',
            'surf', 'bodyboard', 'natacao', 'nadar', 'swimming', 'ciclismo', 'cycling', 'bicicleta', 'btt', 'bike',
            'skate', 'ski', 'snowboard', 'artes marciais', 'martial arts', 'boxe', 'boxing', 'judo', 'karate',
            'jiu jitsu', 'escalada', 'climbing', 'rock climbing', 'andebol', 'handball', 'rugby', 'formula 1', 'f1', 'motociclismo'],
        'exercicio' => ['desporto', 'sport', 'sports', 'ginasio', 'gym', 'fitness', 'musculacao', 'crossfit', 'treinar',
            'treino', 'workout', 'yoga', 'pilates', 'correr', 'corrida', 'running', 'maratona', 'marathon',
            'calistenia', 'calisthenics'],
        'natureza' => ['natureza', 'nature', 'ar livre', 'outdoors', 'caminhadas', 'caminhar', 'hiking', 'trekking',
            'trilhos', 'montanha', 'mountains', 'campismo', 'camping', 'praia', 'beach', 'mar', 'sea', 'oceano', 'surf',
            'pesca', 'fishing', 'jardinagem', 'gardening', 'plantas', 'plants', 'por do sol', 'sunset'],
        'viagens' => ['viajar', 'viagens', 'viagem', 'travel', 'travelling', 'traveling', 'roadtrips', 'road trips',
            'road trip', 'mochilar', 'backpacking', 'conhecer o mundo', 'turismo'],
        'gastronomia' => ['culinaria', 'cozinhar', 'cozinha', 'cooking', 'comida', 'food', 'foodie', 'gastronomia',
            'restaurantes', 'restaurants', 'comer', 'pastelaria', 'baking', 'sushi', 'brunch', 'cafe', 'coffee',
            'vinho', 'wine', 'cerveja', 'beer', 'cocktails', 'cocktail'],
        'leitura' => ['ler', 'leitura', 'livros', 'reading', 'books', 'literatura', 'literature', 'poesia', 'poetry',
            'escrever', 'escrita', 'writing', 'banda desenhada', 'comics', 'manga'],
        'jogos' => ['videojogos', 'video jogos', 'jogos de video', 'video games', 'videogames', 'gaming', 'gamer',
            'games', 'playstation', 'ps5', 'xbox', 'nintendo', 'esports', 'jogos de tabuleiro', 'board games',
            'xadrez', 'chess', 'jogos online', 'pc gaming'],
        'arte' => ['arte', 'art', 'arts', 'desenho', 'desenhar', 'drawing', 'pintura', 'pintar', 'painting',
            'fotografia', 'photography', 'fotos', 'museus', 'museums', 'exposicoes', 'design', 'teatro', 'theatre',
            'theater', 'ceramica', 'artesanato', 'crafts', 'escultura', 'arquitetura', 'architecture'],
        'moda' => ['moda', 'fashion', 'roupa', 'clothes', 'compras', 'shopping', 'maquilhagem', 'makeup'],
        'animais' => ['animais', 'animals', 'caes', 'cao', 'dogs', 'dog', 'gatos', 'gato', 'cats', 'cat', 'cavalos',
            'horses', 'equitacao', 'horse riding', 'pets', 'animais de estimacao'],
        'tecnologia' => ['tecnologia', 'technology', 'tech', 'programacao', 'programming', 'coding', 'informatica',
            'computadores', 'computers', 'ciencia', 'science', 'astronomia', 'astronomy', 'robotica', 'robotics',
            'inteligencia artificial', 'ia', 'ai'],
        'noite' => ['festas', 'party', 'parties', 'partying', 'discotecas', 'discoteca', 'clubbing', 'bares', 'bars',
            'vida noturna', 'nightlife', 'sair a noite', 'sair com amigos'],
    ];

    /** @var array<string, string[]> palavra-chave normalizada => grupos, da mais longa para a mais curta */
    private array $keywords = [];

    public function __construct() {
        foreach (self::GROUPS as $group => $words) {
            foreach ($words as $word) {
                $key = self::normalize($word);
                if ($key !== '' && !in_array($group, $this->keywords[$key] ?? [], true)) {
                    $this->keywords[$key][] = $group;
                }
            }
        }
        uksort($this->keywords, static fn ($a, $b) => strlen((string) $b) <=> strlen((string) $a) ?: strcmp((string) $a, (string) $b));
    }

    public static function normalize(string $taste): string {
        $text = mb_strtolower(trim($taste), 'UTF-8');
        $text = strtr($text, [
            'á' => 'a', 'à' => 'a', 'â' => 'a', 'ã' => 'a', 'ä' => 'a', 'å' => 'a',
            'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e',
            'í' => 'i', 'ì' => 'i', 'î' => 'i', 'ï' => 'i',
            'ó' => 'o', 'ò' => 'o', 'ô' => 'o', 'õ' => 'o', 'ö' => 'o',
            'ú' => 'u', 'ù' => 'u', 'û' => 'u', 'ü' => 'u',
            'ç' => 'c', 'ñ' => 'n', 'ý' => 'y', 'ÿ' => 'y', 'œ' => 'oe', 'æ' => 'ae', 'ß' => 'ss',
        ]);
        $text = (string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', $text);
        $words = preg_split('/\s+/', trim($text), -1, PREG_SPLIT_NO_EMPTY) ?: [];
        return implode(' ', array_map([self::class, 'singular'], $words));
    }

    // Plural simples de pt/en; basta ser igual dos dois lados, não precisa de ser gramaticalmente perfeito.
    private static function singular(string $word): string {
        if (strlen($word) <= 3 || !str_ends_with($word, 's') || str_ends_with($word, 'ss')) {
            return $word;
        }
        foreach (['oes' => 'ao', 'aes' => 'ao', 'ais' => 'al', 'eis' => 'el', 'ois' => 'ol', 'uis' => 'ul'] as $plural => $single) {
            if (str_ends_with($word, $plural)) {
                return substr($word, 0, -3) . $single;
            }
        }
        if (preg_match('/[rz]es$/', $word) && strlen($word) > 4) {
            return substr($word, 0, -2);
        }
        return substr($word, 0, -1);
    }

    /** @return string[] grupos a que o gosto pertence */
    public function groups(string $taste): array {
        $text = ' ' . self::normalize($taste) . ' ';
        $groups = [];
        foreach ($this->keywords as $keyword => $keywordGroups) {
            $needle = ' ' . $keyword . ' ';
            if (str_contains($text, $needle)) {
                // Tira a expressão para "artes marciais" não contar também como "arte".
                $text = str_replace($needle, '  ', $text);
                array_push($groups, ...$keywordGroups);
            }
        }
        return array_values(array_unique($groups));
    }

    /**
     * Ordena os gostos do perfil: em comum, depois parecidos, depois os restantes, mantendo a ordem original
     * dentro de cada grupo. Cada gosto recebe 'afinidade' => 'comum' | 'parecido' | null.
     *
     * @param array<int, array{nome: string}> $profileTastes
     * @param string[] $viewerTastes
     * @return array{gostos: array<int, array>, comuns: int, parecidos: int}
     */
    public function compare(array $profileTastes, array $viewerTastes): array {
        $viewerNames = [];
        $viewerGroups = [];
        foreach ($viewerTastes as $taste) {
            $name = self::normalize((string) $taste);
            if ($name === '') {
                continue;
            }
            $viewerNames[$name] = true;
            foreach ($this->groups((string) $taste) as $group) {
                $viewerGroups[$group] = true;
            }
        }

        $buckets = [self::COMMON => [], self::SIMILAR => [], '' => []];
        foreach ($profileTastes as $taste) {
            $name = (string) ($taste['nome'] ?? '');
            $affinity = null;
            if ($viewerNames !== [] && isset($viewerNames[self::normalize($name)])) {
                $affinity = self::COMMON;
            } elseif ($viewerGroups !== []) {
                foreach ($this->groups($name) as $group) {
                    if (isset($viewerGroups[$group])) {
                        $affinity = self::SIMILAR;
                        break;
                    }
                }
            }
            $taste['afinidade'] = $affinity;
            $buckets[$affinity ?? ''][] = $taste;
        }

        return [
            'gostos' => array_merge($buckets[self::COMMON], $buckets[self::SIMILAR], $buckets['']),
            'comuns' => count($buckets[self::COMMON]),
            'parecidos' => count($buckets[self::SIMILAR]),
        ];
    }
}
