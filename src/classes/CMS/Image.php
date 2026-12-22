<?php
declare(strict_types=1);

namespace App\CMS;

use InvalidArgumentException;
use RuntimeException;
use Throwable;

class Image {
    private const MAX_PROFILE_PHOTOS = 6;
    private const MAX_WIDTH = 12000;
    private const MAX_HEIGHT = 12000;
    private const MAX_PIXELS = 64_000_000;
    private const PROFILE_TYPES = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/gif' => 'gif',
        'image/webp' => 'webp',
        'image/heic' => 'heic',
        'image/heif' => 'heif',
        'image/heic-sequence' => 'heic',
        'image/heif-sequence' => 'heif'
    ];
    private $db;

    public function __construct($db) {
        $this->db = $db;
    }

    // Nome com que uma foto de perfil fica depois de preparada (o worker grava sempre WebP).
    public static function readyProfileName(string $filename): string {
        $base = pathinfo(basename($filename), PATHINFO_FILENAME);
        return $base === '' ? 'default.webp' : $base . '.webp';
    }

    /*
     * Prepara as fotos pendentes do membro, por ordem (a principal primeiro).
     * $budgetSeconds limita o tempo gasto (null = sem limite, como no worker);
     * só começa uma foto nova enquanto houver tempo. $wait espera pela vez se outro
     * processo estiver a preparar as fotos deste membro. Devolve quantas ficam pendentes.
     */
    public function processPendingProfilePhotos(string $memberId, ?float $budgetSeconds = null, bool $wait = true): int {
        if (!class_exists(\Imagick::class)) {
            return $this->pendingProfilePhotoCount($memberId);
        }
        $lock = $this->lockProfilePhotos($memberId, $wait);
        if ($lock === false) {
            return $this->pendingProfilePhotoCount($memberId);
        }
        $start = microtime(true);
        $directory = APP_ROOT . '/public/imagens/fotos-perfil-temp/';
        try {
            do {
                $progress = false;
                foreach ($this->getUploadTemp($memberId) as $row) {
                    if ($budgetSeconds !== null && microtime(true) - $start >= $budgetSeconds) {
                        return $this->pendingProfilePhotoCount($memberId);
                    }
                    $name = basename((string) ($row['nome_arquivo'] ?? ''));
                    if ($name === '' || !is_file($directory . $name)) {
                        if (($row['status'] ?? null) === 'pendente' && $name !== '') {
                            // Sem o ficheiro, nunca ficará pronta: sai do perfil e não fica à espera para sempre.
                            error_log('Imagem temporária não encontrada: ' . $directory . $name);
                            $this->db->runSQL(
                                "UPDATE fotos_perfil SET status = 'erro'
                                    WHERE id = :id AND membro_id = :member AND status = 'pendente'",
                                ['id' => $row['id'], 'member' => $memberId]
                            );
                        }
                        continue;
                    }
                    try {
                        $this->createImage($memberId, $name, $directory . $name, 'perfil');
                    } catch (Throwable $error) {
                        error_log(sprintf(
                            'Erro ao processar a foto %s do membro %s: %s',
                            $name,
                            $memberId,
                            $error->getMessage()
                        ));
                    }
                    $progress = true;
                }
                // Volta a ler: entretanto podem ter chegado fotos novas deste membro.
            } while ($progress);
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
        return $this->pendingProfilePhotoCount($memberId);
    }

    public function pendingProfilePhotoCount(string $memberId): int {
        return (int) $this->db->runSQL(
            "SELECT COUNT(*) FROM fotos_perfil WHERE membro_id = :id AND status = 'pendente'",
            ['id' => $memberId]
        )->fetchColumn();
    }

    /** Quantas das fotografias acabadas de receber não puderam ser preparadas. */
    public function failedProfilePhotoCount(string $memberId, array $filenames): int {
        if (!$filenames) {
            return 0;
        }
        $failed = $this->db->runSQL(
            "SELECT nome_arquivo FROM fotos_perfil WHERE membro_id = :id AND status = 'erro'",
            ['id' => $memberId]
        )->fetchAll();
        return count(array_intersect($filenames, array_column($failed, 'nome_arquivo')));
    }

    /*
     * Rede de segurança para fotos que ficaram pendentes (por exemplo, um worker que não arrancou):
     * se ninguém as estiver a preparar, arranca o worker. Barato quando não há nada pendente.
     */
    public function resumeProfilePhotos(string $memberId): void {
        if ($this->pendingProfilePhotoCount($memberId) === 0) {
            return;
        }
        $lock = $this->lockProfilePhotos($memberId, false);
        if ($lock === false) {
            return;
        }
        flock($lock, LOCK_UN);
        fclose($lock);
        try {
            $this->startProfileWorker($memberId);
        } catch (Throwable $error) {
            error_log('[profile-photos] ' . $error->getMessage());
        }
    }

    /** @return resource|false */
    private function lockProfilePhotos(string $memberId, bool $wait) {
        $directory = APP_ROOT . '/var/lock';
        try {
            $this->garantirPasta($directory);
        } catch (Throwable) {
            return false;
        }
        $handle = @fopen($directory . '/profile-photos-' . hash('sha256', $memberId) . '.lock', 'c');
        if ($handle === false) {
            return false;
        }
        $deadline = microtime(true) + ($wait ? 120 : 0);
        do {
            if (flock($handle, LOCK_EX | LOCK_NB)) {
                return $handle;
            }
            if ($wait) {
                usleep(200000);
            }
        } while ($wait && microtime(true) < $deadline);
        fclose($handle);
        return false;
    }

    public function getUploadTemp(string $memberId): array {
        return $this->db->runSQL(
            "SELECT id, nome_arquivo, membro_id, ordem, status
                FROM fotos_perfil
                WHERE membro_id = :id AND (status = 'pendente' OR status IS NULL)
                ORDER BY ordem IS NULL, ordem",
            ['id' => $memberId]
        )->fetchAll();
    }

    public function receiveProfileUploads(array $files): array {
        if (!isset($files['tmp_name']) || !is_array($files['tmp_name'])) {
            return [];
        }
        if (count($files['tmp_name']) > self::MAX_PROFILE_PHOTOS) {
            throw new \LengthException('Podes adicionar no máximo 6 fotografias.');
        }
        $directory = APP_ROOT . '/public/imagens/fotos-perfil-temp/';
        $this->garantirPasta($directory);
        $maxSize = defined('MAX_SIZE') ? (int) MAX_SIZE : 25 * 1024 * 1024;
        $stored = [];
        try {
            foreach ($files['tmp_name'] as $index => $temporary) {
                $error = (int) ($files['error'][$index] ?? UPLOAD_ERR_NO_FILE);
                if ($error === UPLOAD_ERR_NO_FILE) {
                    continue;
                }
                if ($error !== UPLOAD_ERR_OK || !is_string($temporary) || !is_uploaded_file($temporary)) {
                    throw new InvalidArgumentException('Não foi possível receber uma das fotografias.');
                }
                $size = (int) ($files['size'][$index] ?? 0);
                if ($size < 1 || $size > $maxSize) {
                    throw new InvalidArgumentException('Uma das fotografias é demasiado grande ou está vazia.');
                }
                $mime = (new \finfo(FILEINFO_MIME_TYPE))->file($temporary);
                if (!is_string($mime) || !isset(self::PROFILE_TYPES[$mime])) {
                    throw new InvalidArgumentException('Usa fotografias JPEG, PNG, GIF, WebP ou HEIC.');
                }
                $name = basename(\create_filename('foto.' . self::PROFILE_TYPES[$mime]));
                if (!move_uploaded_file($temporary, $directory . $name)) {
                    throw new RuntimeException('Não foi possível guardar uma das fotografias.');
                }
                $stored[] = $name;
                /*
                 * Confirma já que a fotografia abre: só depois é que as antigas podem ser trocadas.
                 * Antes, uma foto que falhasse a meio desaparecia e a app dizia que tinha guardado.
                 */
                if (class_exists(\Imagick::class)) {
                    try {
                        if (str_starts_with($mime, 'image/hei')) {
                            $converted = $this->convertHeic($directory . $name);
                            $jpeg = pathinfo($name, PATHINFO_FILENAME) . '.jpg';
                            $stored[] = $jpeg;
                            if (!copy($converted, $directory . $jpeg)) {
                                throw new RuntimeException('Não foi possível guardar a fotografia convertida.');
                            }
                            @unlink($converted);
                            @unlink($directory . $name);
                            array_splice($stored, -2, 1);
                            $name = $jpeg;
                        }
                        $this->validarImagemEntrada($directory . $name);
                    } catch (Throwable $error) {
                        error_log('[profile-photos] Fotografia recusada (' . $mime . '): ' . $error->getMessage());
                        throw new InvalidArgumentException(
                            'Não conseguimos abrir uma das fotografias. Escolhe outra ou tira uma nova.',
                            0,
                            $error
                        );
                    }
                }
            }
        } catch (Throwable $error) {
            $this->discardProfileUploads($stored);
            throw $error;
        }
        return $stored;
    }

    public function syncProfilePhotos(string $memberId, array $newPhotos, $requestedOrder, $requestedRemovals): array {
        $order = $this->normalizarLista($requestedOrder);
        $remove = array_fill_keys($this->normalizarLista($requestedRemovals), true);
        $managesTransaction = !$this->db->inTransaction();
        try {
            if ($managesTransaction) {
                $this->db->beginTransaction();
            }
            $rows = $this->db->runSQL(
                'SELECT id, nome_arquivo, status
                    FROM fotos_perfil
                    WHERE membro_id = :id
                    ORDER BY ordem IS NULL, ordem, id FOR UPDATE',
                ['id' => $memberId]
            )->fetchAll();
            $existing = [];
            foreach ($rows as $row) {
                $id = (string) $row['id'];
                $existing[$id] = $row;
                if (($row['status'] ?? '') === 'erro') {
                    $remove[$id] = true;
                }
            }
            $items = [];
            $usedExisting = [];
            $usedNew = [];
            foreach ($order as $token) {
                if (str_starts_with($token, 'existente:')) {
                    $id = substr($token, 10);
                    if (isset($existing[$id]) && !isset($remove[$id]) && !isset($usedExisting[$id])) {
                        $items[] = ['existing', $id];
                        $usedExisting[$id] = true;
                    }
                } elseif (preg_match('/^nova:(\d+)$/', $token, $match)) {
                    $index = (int) $match[1];
                    if (isset($newPhotos[$index]) && !isset($usedNew[$index])) {
                        $items[] = ['new', $newPhotos[$index]];
                        $usedNew[$index] = true;
                    }
                }
            }
            foreach ($existing as $id => $_) {
                if (!isset($remove[$id]) && !isset($usedExisting[$id])) {
                    $items[] = ['existing', $id];
                }
            }
            foreach ($newPhotos as $index => $name) {
                if (!isset($usedNew[$index])) {
                    $items[] = ['new', $name];
                }
            }
            if (count($items) > self::MAX_PROFILE_PHOTOS) {
                throw new \LengthException('Podes manter no máximo 6 fotografias.');
            }
            $deletedFiles = [];
            foreach ($remove as $id => $_) {
                if (!isset($existing[$id])) {
                    continue;
                }
                $deletedFiles[] = (string) $existing[$id]['nome_arquivo'];
                $this->db->runSQL('DELETE FROM fotos_perfil WHERE id = :photo AND membro_id = :member', [
                    'photo' => $id,
                    'member' => $memberId
                ]);
            }
            $this->db->runSQL('UPDATE fotos_perfil SET ordem = COALESCE(ordem, 0) + 1000 WHERE membro_id = :id', [
                'id' => $memberId
            ]);
            foreach ($items as $position => [$type, $value]) {
                if ($type === 'existing') {
                    $this->db->runSQL(
                        'UPDATE fotos_perfil SET ordem = :position WHERE id = :photo AND membro_id = :member',
                        ['position' => $position, 'photo' => $value, 'member' => $memberId]
                    );
                } else {
                    $this->db->runSQL(
                        "INSERT INTO fotos_perfil (nome_arquivo, membro_id, ordem, status)
                            VALUES (:name, :member, :position, 'pendente')",
                        ['name' => $value, 'member' => $memberId, 'position' => $position]
                    );
                }
            }
            if ($managesTransaction) {
                $this->db->commit();
            }
            return $deletedFiles;
        } catch (Throwable $error) {
            if ($managesTransaction && $this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $error;
        }
    }

    public function discardProfileUploads(array $filenames): void {
        $this->deleteFiles($filenames, [APP_ROOT . '/public/imagens/fotos-perfil-temp/']);
    }

    public function deleteProfileFiles(array $filenames): void {
        // Uma foto removida ainda pendente pode já ter a versão WebP (o worker estava a meio).
        foreach ($filenames as $filename) {
            $filenames[] = self::readyProfileName((string) $filename);
        }
        $this->deleteFiles($filenames, [
            APP_ROOT . '/public/imagens/fotos-perfil-temp/',
            APP_ROOT . '/public/imagens/fotos-perfil/',
            APP_ROOT . '/public/imagens/fotos-perfil-originais/'
        ]);
    }

    public function startProfileWorker(string $memberId): void {
        $worker = APP_ROOT . '/profile-image-worker.php';
        $log = APP_ROOT . '/var/log/profile-image-worker.log';
        if (!is_file($worker)) {
            throw new RuntimeException('O worker das fotografias não existe.');
        }
        $this->garantirPasta(dirname($log));
        $php = is_executable('/usr/bin/php') ? '/usr/bin/php' : PHP_BINARY;
        $command = sprintf(
            'nohup %s %s %s >> %s 2>&1 < /dev/null &',
            escapeshellarg($php),
            escapeshellarg($worker),
            escapeshellarg($memberId),
            escapeshellarg($log)
        );
        exec($command, $output, $code);
        if ($code !== 0) {
            throw new RuntimeException('Não foi possível iniciar o worker das fotografias.');
        }
    }

    public function createImage(string $memberId, string $filename, string $temporary, string $type): void {
        if (!is_file($temporary)) {
            throw new RuntimeException('A imagem temporária não foi encontrada.');
        }
        $source = $temporary;
        $created = [];
        try {
            $mime = (new \finfo(FILEINFO_MIME_TYPE))->file($temporary);
            if (in_array($mime, ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'], true)) {
                $source = $this->convertHeic($temporary);
            }
            $this->validarImagemEntrada($source);
            $basename = pathinfo($filename, PATHINFO_FILENAME) . '.webp';
            if ($type === 'perfil') {
                $square = APP_ROOT . '/public/imagens/fotos-perfil/' . $basename;
                $original = APP_ROOT . '/public/imagens/fotos-perfil-originais/' . $basename;
                $created = [$square, $original];
                $this->writeWebp($source, $original, 2400, false, 90);
                // A quadrada sai da versão já reduzida: não volta a descodificar a fotografia inteira.
                $this->writeWebp($original, $square, 1200, true, 84);
            } elseif ($type === 'receita' || $type === 'publicacao') {
                $directory = $type === 'receita' ? '/public/imagens/comida/' : '/public/posts/';
                $destination = APP_ROOT . $directory . $basename;
                $created = [$destination];
                $this->writeWebp($source, $destination, 1440, false, 82, true);
            } else {
                throw new InvalidArgumentException('Tipo de imagem inválido.');
            }
            $updated = $this->db->runSQL(
                "UPDATE fotos_perfil
                    SET nome_arquivo = :new_name, status = 'completo'
                    WHERE membro_id = :member AND nome_arquivo = :old_name",
                ['new_name' => $basename, 'member' => $memberId, 'old_name' => $filename]
            );
            if ($type === 'perfil' && $updated->rowCount() === 0) {
                // A foto foi removida enquanto era preparada: não deixa ficheiros órfãos.
                foreach ($created as $path) {
                    if (is_file($path)) {
                        @unlink($path);
                    }
                }
            }
        } catch (Throwable $error) {
            foreach ($created as $path) {
                if (is_file($path)) {
                    @unlink($path);
                }
            }
            $this->db->runSQL(
                "UPDATE fotos_perfil
                    SET status = 'erro'
                    WHERE membro_id = :member AND nome_arquivo = :name",
                ['member' => $memberId, 'name' => $filename]
            );
            throw $error;
        } finally {
            if ($source !== $temporary && is_file($source)) {
                @unlink($source);
            }
            if (is_file($temporary)) {
                @unlink($temporary);
            }
        }
    }

    private function convertHeic(string $source): string {
        $destination = sys_get_temp_dir() . '/' . uniqid('perfil_', true) . '.jpg';
        $magick = trim((string) shell_exec('command -v magick 2>/dev/null'));
        if ($magick === '') {
            $magick = trim((string) shell_exec('command -v convert 2>/dev/null'));
        }
        $commands = [];
        if ($magick !== '') {
            $commands[] =
                escapeshellcmd($magick) .
                ' ' .
                escapeshellarg($source . '[0]') .
                ' -auto-orient ' .
                escapeshellarg($destination);
        }
        $commands[] = '/usr/bin/heif-convert -q 100 ' . escapeshellarg($source) . ' ' . escapeshellarg($destination);
        $commands[] = 'ffmpeg -y -i ' . escapeshellarg($source) . ' -vframes 1 -q:v 2 ' . escapeshellarg($destination);
        foreach ($commands as $command) {
            exec($command . ' 2>&1', $output, $code);
            if ($code === 0 && is_file($destination) && filesize($destination) > 0) {
                return $destination;
            }
            $output = [];
        }
        if (is_file($destination)) {
            @unlink($destination);
        }
        throw new RuntimeException('Não foi possível converter a fotografia HEIC.');
    }

    private function writeWebp(
        string $source,
        string $destination,
        int $size,
        bool $crop,
        int $quality,
        bool $enhance = false
    ): void {
        $this->garantirPasta(dirname($destination));
        $this->aplicarLimitesImagick();
        $image = new \Imagick();
        try {
            // O descodificador JPEG reduz logo ao ler: as fotos de 48 MP deixam de esgotar a memória.
            $image->setOption('jpeg:size', ($size * 2) . 'x' . ($size * 2));
            $image->readImage($source . '[0]');
            $image->autoOrient();
            $image->transformImageColorspace(\Imagick::COLORSPACE_SRGB);
            if ($crop) {
                $image->cropThumbnailImage($size, $size);
            } elseif ($image->getImageWidth() > $size || $image->getImageHeight() > $size) {
                $image->thumbnailImage($size, $size, true);
            }
            $image->unsharpMaskImage(0, 0.65, 1.0, 0.03);
            if ($enhance) {
                $image->modulateImage(100, 105, 100);
            }
            $image->setImageFormat('webp');
            $image->setImageCompressionQuality($quality);
            $image->setOption('webp:method', '4');
            $image->stripImage();
            if (!$image->writeImage($destination)) {
                throw new RuntimeException('Não foi possível escrever a imagem.');
            }
        } finally {
            $image->clear();
            $image->destroy();
        }
    }

    private function validarImagemEntrada(string $path): void {
        $this->aplicarLimitesImagick();
        $image = new \Imagick();
        try {
            $image->pingImage($path . '[0]');
            $width = $image->getImageWidth();
            $height = $image->getImageHeight();
            if (
                $width < 1 ||
                $height < 1 ||
                $width > self::MAX_WIDTH ||
                $height > self::MAX_HEIGHT ||
                $width * $height > self::MAX_PIXELS
            ) {
                throw new RuntimeException('A fotografia tem dimensões demasiado grandes.');
            }
        } catch (RuntimeException $error) {
            throw $error;
        } catch (Throwable $error) {
            throw new RuntimeException('A fotografia recebida não é válida.', 0, $error);
        } finally {
            $image->clear();
            $image->destroy();
        }
    }

    private function aplicarLimitesImagick(): void {
        $limits = [
            \Imagick::RESOURCETYPE_MEMORY => 256 * 1024 * 1024,
            \Imagick::RESOURCETYPE_MAP => 512 * 1024 * 1024,
            \Imagick::RESOURCETYPE_DISK => 1024 * 1024 * 1024,
            \Imagick::RESOURCETYPE_AREA => self::MAX_PIXELS,
            \Imagick::RESOURCETYPE_THREAD => 1
        ];
        foreach ($limits as $type => $value) {
            \Imagick::setResourceLimit($type, $value);
        }
    }

    private function normalizarLista($values): array {
        if (!is_array($values)) {
            return [];
        }
        $result = [];
        foreach ($values as $value) {
            if (!is_scalar($value)) {
                continue;
            }
            $value = trim((string) $value);
            if ($value !== '') {
                $result[$value] = $value;
            }
        }
        return array_values($result);
    }

    private function deleteFiles(array $filenames, array $directories): void {
        foreach (array_unique($filenames) as $filename) {
            $filename = basename((string) $filename);
            if ($filename === '' || $filename === 'default.webp') {
                continue;
            }
            foreach ($directories as $directory) {
                $path = $directory . $filename;
                if (is_file($path) && !@unlink($path)) {
                    error_log('Não foi possível apagar: ' . $path);
                }
            }
        }
    }

    private function garantirPasta(string $directory): void {
        if (!is_dir($directory) && !mkdir($directory, 0775, true) && !is_dir($directory)) {
            throw new RuntimeException('Não foi possível criar a pasta das imagens.');
        }
    }
}
