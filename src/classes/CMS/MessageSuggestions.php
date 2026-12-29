<?php
declare(strict_types=1);

namespace App\CMS;

/*
 * Mensagens sugeridas para quebrar o gelo no mini menu.
 *
 * Só regras e frases escritas por nós (em MessageSuggestionPhrases): nada sai do servidor e não há IA. Partem do que a pessoa mostra no
 * perfil (gostos e, se faltar matéria, a descrição). Os gostos de quem escreve só servem para dizer "também".
 * As frases evitam palavras com género, porque não sabemos como a pessoa quer ser tratada.
 *
 * A escolha é estável durante o dia para o mesmo par e muda de pessoa para pessoa, para ninguém receber
 * a mesma mensagem de toda a gente.
 */
final class MessageSuggestions {
    public const TOTAL = 3;
    public const MAX_LENGTH = 140;
    private const MAX_TASTE = 28;

    // Grupo de TasteAffinity => tema, para gostos que só reconhecemos em parte ("Música rock").
    private const GROUP_THEMES = [
        'cinema' => 'cinema', 'musica' => 'musica', 'danca' => 'danca', 'desporto' => 'desporto', 'exercicio' => 'ginasio',
        'natureza' => 'natureza', 'viagens' => 'viagens', 'gastronomia' => 'comida', 'leitura' => 'leitura',
        'jogos' => 'jogos', 'arte' => 'arte', 'moda' => 'moda', 'animais' => 'animais', 'tecnologia' => 'tecnologia',
        'noite' => 'noite',
    ];

    // Os gostos são texto livre: a app não deve sugerir mensagens com estes, mesmo que estejam no perfil.
    private const AVOID = '/(?:\b(?:sex\w*|porn\w*|nude\w*|nudes?|foder|foda\w*|fuck\w*|caralh\w*|putas?|putaria|cona|pila|mamas?|tits|dick|'
        . 'pussy|bdsm|fetich\w*|fetish\w*|drogas?|drugs?|cocaina|cocaine|erva|weed|ganza|charros?|mdma|armas?|guns?|matar|kill\w*|'
        . 'suicid\w*|nazi\w*|onlyfans)\b)|https?:|www\.|@|\d{6,}/iu';

    // Uma descrição com negações pode dizer o contrário do que a palavra sugere.
    private const NEGATION = '/\b(?:nao|nunca|sem|odeio|detesto|nem|not|never|no|hate|dislike|don t|dont|without|can t|cant)\b/u';
    // Curtas ou ambíguas demais para procurar no meio de um texto.
    private const NOT_IN_BIO = ['ler', 'pop', 'rap', 'manga', 'carta', 'compra', 'design', 'arte', 'rock', 'nature', 'foto',
        'art', 'book', 'cat', 'dog', 'film', 'series', 'pet', 'beach', 'party', 'food', 'travel', 'training',
        'ia', 'ai', 'mar', 'sea', 'ocean', 'oceano', 'neve', 'snow', 'cha', 'tea', 'car', 'flor', 'flower', 'estrela', 'star',
        'historia', 'history', 'lingua', 'language', 'idioma', 'computer', 'computador', 'comer', 'eating', 'dormir', 'sleep',
        'sleeping', 'amigo', 'friend', 'amizade', 'familia', 'family', 'comedia', 'comedy'];

    private TasteAffinity $affinity;
    /** @var array<string, array{0: string, 1: string, 2: string}> gosto normalizado => [tema, pt, en] */
    private array $known = [];

    public function __construct(private Database $db) {
        $this->affinity = new TasteAffinity();
        foreach (MessageSuggestionPhrases::THEMES as $theme => [$tastes]) {
            foreach ($tastes as $names) {
                foreach ($names as $name) {
                    $this->known[TasteAffinity::normalize($name)] ??= [$theme, $names[0], $names[1]];
                }
            }
        }
    }

    /**
     * Quem chama já confirmou que $viewerId pode ver o perfil de $targetId.
     *
     * @return array<int, array{text: string, kind: string, about: ?string}>
     *         kind: comum | gosto | descricao | geral; about: o gosto (ou null)
     */
    public function forPair(string $viewerId, string $targetId, string $language): array {
        $target = $this->db->runSQL('SELECT primeiro_nome, bio FROM membros WHERE id = :id LIMIT 1', ['id' => $targetId])->fetch();
        if (!$target) return [];
        $member = new Member($this->db);
        return $this->build(
            (string) $target['primeiro_nome'],
            $member->tasteNames($targetId),
            (string) ($target['bio'] ?? ''),
            $member->tasteNames($viewerId),
            $language,
            $viewerId . '|' . $targetId . '|' . gmdate('Y-m-d')
        );
    }

    /**
     * Perguntas para um gosto do perfil, quando alguém o prime. Quem chama já confirmou o acesso ao perfil.
     *
     * @return array<int, array{question: string, text: string}> question: só a pergunta; text: a mensagem completa
     */
    public function forTaste(string $viewerId, string $targetId, string $taste, string $language): array {
        $taste = $this->confirm($targetId, $taste);
        if ($taste === null) return [];
        $language = $language === 'pt' ? 'pt' : 'en';
        $compared = $this->affinity->compare([['nome' => $taste]], (new Member($this->db))->tasteNames($viewerId));
        $kind = $compared['comuns'] > 0 ? 'comum' : 'gosto';
        $cards = [];
        for ($i = 0; $i < self::TOTAL; $i++) {
            $card = $this->tasteCard($taste, $kind, $language, $viewerId . '|' . $targetId . '|' . gmdate('Y-m-d') . $i, $cards);
            if ($card === null || in_array($card['question'], array_column($cards, 'question'), true)) break;
            $cards[] = $card;
        }
        return array_map(static fn (array $card) => ['question' => $card['question'], 'text' => $card['text']], $cards);
    }

    /** O gosto tal como está no perfil (ou o que a descrição refere), ou null se não for dessa pessoa. */
    public function confirm(string $memberId, string $taste, string $source = MessageTaste::TASTE): ?string {
        $taste = trim((string) preg_replace('/\s+/u', ' ', $taste));
        if ($taste === '' || mb_strlen($taste, 'UTF-8') > 80) return null;
        $normalized = TasteAffinity::normalize($taste);
        if ($source === MessageTaste::BIO) {
            $bio = (string) $this->db->runSQL('SELECT bio FROM membros WHERE id = :id LIMIT 1', ['id' => $memberId])->fetchColumn();
            $name = $this->known[$normalized][1] ?? null;
            return $name !== null && in_array($name, $this->bioTastes($bio), true) ? $name : null;
        }
        $similar = null;
        foreach ((new Member($this->db))->tasteNames($memberId) as $name) {
            $clean = trim((string) preg_replace('/\s+/u', ' ', $name));
            if ($clean === $taste) return $clean;
            if ($normalized !== '' && TasteAffinity::normalize($clean) === $normalized) $similar ??= $clean;
        }
        return $similar;
    }

    /** @param string[] $tastes @param string[] $viewerTastes */
    public function build(string $firstName, array $tastes, string $bio, array $viewerTastes, string $language, string $seed): array {
        $language = $language === 'pt' ? 'pt' : 'en';
        $cards = [];
        $themes = [];
        $repeated = [];

        // Em comum primeiro, depois parecidos, depois os outros; dentro de cada grupo varia com o par.
        usort($tastes, static fn ($a, $b) => self::pick($seed . $a, PHP_INT_MAX) <=> self::pick($seed . $b, PHP_INT_MAX));
        $compared = $this->affinity->compare(array_map(static fn ($name) => ['nome' => (string) $name], $tastes), $viewerTastes);
        $ranked = [];
        foreach ($compared['gostos'] as $position => $taste) {
            $known = $this->theme($taste['nome']) !== null;
            // Um gosto que não reconhecemos dá uma frase mais vaga: fica para o fim do seu grupo.
            $rank = match ($taste['afinidade']) { TasteAffinity::COMMON => 0, TasteAffinity::SIMILAR => 2, default => 4 };
            $ranked[] = [$rank + ($known ? 0 : ($rank === 0 ? 1 : 5)), $position, $taste];
        }
        usort($ranked, static fn ($a, $b) => [$a[0], $a[1]] <=> [$b[0], $b[1]]);

        foreach ($ranked as [, , $taste]) {
            if (count($cards) >= self::TOTAL) break;
            $kind = $taste['afinidade'] === TasteAffinity::COMMON ? 'comum' : 'gosto';
            $card = $this->tasteCard($taste['nome'], $kind, $language, $seed, $cards);
            if ($card === null) continue;
            // Três perguntas sobre temas diferentes; os repetidos só entram se faltarem cartões.
            if (isset($themes[$card['theme']])) {
                $repeated[] = [$taste['nome'], $kind];
                continue;
            }
            $themes[$card['theme']] = true;
            $cards[] = $card;
        }
        foreach ($this->bioTastes($bio) as $name) {
            if (count($cards) >= self::TOTAL) break;
            $card = $this->tasteCard($name, 'descricao', $language, $seed, $cards);
            if ($card === null || isset($themes[$card['theme']])) continue;
            $themes[$card['theme']] = true;
            $cards[] = $card;
        }
        foreach ($repeated as [$name, $kind]) {
            if (count($cards) >= self::TOTAL) break;
            $cards[] = $this->tasteCard($name, $kind, $language, $seed, $cards);
        }
        $column = $language === 'pt' ? 0 : 1;
        $general = MessageSuggestionPhrases::GENERAL;
        $start = self::pick($seed . 'geral', count($general));
        for ($i = 0; count($cards) < self::TOTAL; $i++) {
            $cards[] = ['text' => $general[($start + $i) % count($general)][$column], 'kind' => 'geral', 'about' => null];
        }

        $cards = array_map(
            static fn (array $card) => ['text' => $card['text'], 'kind' => $card['kind'], 'about' => $card['about']],
            array_slice($cards, 0, self::TOTAL)
        );
        $cards[0]['text'] = $this->greet($firstName, $cards[0]['text'], $language);
        return $cards;
    }

    /** @param array<int, array> $cards os cartões já escolhidos, para não repetir perguntas nem começos */
    private function tasteCard(string $taste, string $kind, string $language, string $seed, array $cards): ?array {
        $taste = trim((string) preg_replace('/\s+/u', ' ', $taste));
        $normalized = TasteAffinity::normalize($taste);
        if ($normalized === '' || self::unsuitable($taste)) return null;
        $theme = $this->theme($taste);
        $known = $this->known[$normalized] ?? null;
        if ($known === null && mb_strlen($taste, 'UTF-8') > self::MAX_TASTE) return null;
        $name = match (true) {
            $known !== null => $known[$language === 'pt' ? 1 : 2],
            // "Música rock" numa frase em inglês: diz só "music".
            $theme !== null && $language === 'en' => MessageSuggestionPhrases::THEMES[$theme][0][0][1],
            default => $this->inSentence($taste),
        };
        $column = $language === 'pt' ? 0 : 1;
        $questions = $theme === null ? MessageSuggestionPhrases::UNKNOWN : MessageSuggestionPhrases::THEMES[$theme][1];
        $question = self::unused(array_column($questions, $column), array_column($cards, 'question'), $seed . $normalized . 'pergunta');
        $openings = MessageSuggestionPhrases::OPENINGS[$theme === null ? $kind . '_livre' : $kind];
        $opening = self::unused(array_column($openings, $column), array_column($cards, 'opening'), $seed . $normalized . 'abertura');
        return [
            'text' => str_replace('{x}', $name, $opening) . ' ' . $question,
            'kind' => $kind,
            'about' => $kind === 'descricao' ? $name : $taste,
            'theme' => $theme ?? 'desconhecido:' . $normalized,
            'question' => $question,
            'opening' => $opening,
        ];
    }

    private function theme(string $taste): ?string {
        $known = $this->known[TasteAffinity::normalize($taste)] ?? null;
        if ($known !== null) return $known[0];
        foreach ($this->affinity->groups($taste) as $group) {
            if (isset(self::GROUP_THEMES[$group])) return self::GROUP_THEMES[$group];
        }
        return null;
    }

    /** "Música rock" → "música rock" a meio da frase; nomes próprios ficam como estão. */
    private function inSentence(string $taste): string {
        $first = preg_split('/\s+/u', $taste)[0];
        $known = $this->known[TasteAffinity::normalize($first)] ?? null;
        $ordinary = $known !== null && mb_strtolower($known[1], 'UTF-8') === $known[1];
        $rest = mb_substr($taste, 1, null, 'UTF-8');
        return $ordinary && $rest === mb_strtolower($rest, 'UTF-8') ? mb_strtolower($taste, 'UTF-8') : $taste;
    }

    /** @return string[] gostos conhecidos referidos na descrição */
    private function bioTastes(string $bio): array {
        $text = ' ' . TasteAffinity::normalize($bio) . ' ';
        if (trim($text) === '' || preg_match(self::NEGATION, $text)) return [];
        $found = [];
        foreach ($this->known as $normalized => [, $name]) {
            $normalized = (string) $normalized;
            if (in_array($normalized, self::NOT_IN_BIO, true)) continue;
            $position = strpos($text, ' ' . $normalized . ' ');
            if ($position !== false) $found[$name] = min($position, $found[$name] ?? PHP_INT_MAX);
        }
        asort($found);
        return array_map('strval', array_keys($found));
    }

    private static function unsuitable(string $text): bool {
        // O segundo teste apanha acentos ("cocaína") e pontuação no meio.
        return preg_match(self::AVOID, $text) === 1 || preg_match(self::AVOID, TasteAffinity::normalize($text)) === 1;
    }

    private function greet(string $firstName, string $text, string $language): string {
        $name = trim((string) preg_replace('/\s+/u', ' ', $firstName));
        $hello = $language === 'pt' ? 'Olá' : 'Hi';
        $usable = $name !== '' && mb_strlen($name, 'UTF-8') <= 20 && preg_match("/^[\p{L}\p{M} .'’-]+$/u", $name) === 1;
        return $hello . ($usable ? ', ' . $name : '') . '! ' . $text;
    }

    /** Uma das frases, à sorte mas sempre a mesma para a mesma semente; evita as já usadas enquanto houver outras. */
    private static function unused(array $phrases, array $used, string $seed): string {
        $free = array_values(array_diff($phrases, $used)) ?: $phrases;
        return $free[self::pick($seed, count($free))];
    }

    private static function pick(string $seed, int $total): int {
        return hexdec(substr(hash('sha256', $seed), 0, 12)) % $total;
    }
}
