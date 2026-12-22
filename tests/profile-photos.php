<?php
// Fotos de perfil: foto principal em todas as consultas, preparação com orçamento de tempo e cadeado,
// fotos sem ficheiro, fotos antigas (status NULL) e ficheiros órfãos. SQLite temporário; ficheiros com
// nomes aleatórios nas pastas reais das imagens, apagados no fim.
(function () {
    $db = new TestDatabase();
    $member = new App\CMS\Member($db);
    $image = new App\CMS\Image($db);
    $messages = new App\CMS\Message($db);
    $safety = new App\CMS\Safety($db);
    $ids = [];
    foreach (['dona', 'amiga'] as $name) {
        $ids[] = $member->create([
            'primeiro_nome' => $name, 'ultimo_nome' => 'Fotos', 'nascimento' => '1990-01-01', 'genero' => 'F',
            'email' => $name . '@fotos.test', 'password' => 'Senha1234', 'sobre_ti' => '', 'nome_seo' => $name
        ]);
    }
    [$a, $b] = $ids;
    $temp = APP_ROOT . '/public/imagens/fotos-perfil-temp/';
    $square = APP_ROOT . '/public/imagens/fotos-perfil/';
    $original = APP_ROOT . '/public/imagens/fotos-perfil-originais/';
    $created = [];
    $prefix = 'margot-teste-' . bin2hex(random_bytes(6)) . '-';
    $makeTemp = function (string $name, string $color = 'red') use ($temp, &$created): string {
        if (!is_dir($temp)) mkdir($temp, 0775, true);
        $source = new Imagick();
        $source->newImage(60, 40, $color, 'jpeg');
        $source->writeImage($temp . $name);
        $source->clear();
        $created[] = $temp . $name;
        return $name;
    };
    $rows = fn (string $id) => $db->runSQL(
        'SELECT id, nome_arquivo, status FROM fotos_perfil WHERE membro_id = :id ORDER BY ordem, id',
        ['id' => $id]
    )->fetchAll();

    try {
        same('abc.webp', App\CMS\Image::readyProfileName('abc.jpg'), 'Nome final WebP');
        same('abc.webp', App\CMS\Image::readyProfileName('../x/abc.heic'), 'Nome final sem pastas');
        same('abc.webp', App\CMS\Image::readyProfileName('abc.webp'), 'Nome final de uma foto pronta');

        // Foto antiga pronta, depois uma nova à frente ainda pendente.
        $old = $prefix . 'antiga.webp';
        $db->runSQL(
            "INSERT INTO fotos_perfil (nome_arquivo, membro_id, ordem, status) VALUES (:name, :id, 0, 'completo')",
            ['name' => $old, 'id' => $a]
        );
        $session = new App\CMS\Session($db);
        $session->id = $a;
        $session->refreshProfilePhoto();
        same($old, $session->foto_perfil, 'Sessão com a foto pronta');
        same($old, basename((string) $messages->memberPreview($a)['foto_url']), 'Mensagens com a foto pronta');

        $new = $makeTemp($prefix . 'nova.jpg');
        $oldId = $rows($a)[0]['id'];
        $image->syncProfilePhotos($a, [$new], ['nova:0', 'existente:' . $oldId], []);
        $session->refreshProfilePhoto();
        same('default.webp', $session->foto_perfil, 'Nova foto principal pendente: placeholder na sessão, não a antiga');
        same('default.webp', basename((string) $messages->memberPreview($a)['foto_url']), 'Nova foto principal pendente: placeholder nas mensagens');
        $safety->block($b, $a);
        same('default.webp', basename((string) $safety->blockedUsers($b)[0]['foto_url']), 'Nova foto principal pendente: placeholder nos bloqueados');
        $profile = $member->get($a);
        same([true, false], array_column($profile['fotos'], 'pendente'), 'Perfil inclui a foto pendente no seu lugar');
        same(['default.webp', $old], array_column($profile['fotos'], 'nome_arquivo'), 'Perfil mostra o placeholder no lugar da nova');
        same($prefix . 'nova.webp', $profile['fotos'][0]['pronta'], 'Perfil sabe o nome final da nova');
        same(1, $image->pendingProfilePhotoCount($a), 'Uma foto pendente');

        // Sem tempo no pedido: nada é preparado.
        same(1, $image->processPendingProfilePhotos($a, 0.0, false), 'Orçamento zero deixa a foto para o worker');
        check(is_file($temp . $new), 'Temporário continua para o worker');

        // Outro processo a preparar as fotos deste membro: o pedido não espera.
        $lockFile = APP_ROOT . '/var/lock/profile-photos-' . hash('sha256', $a) . '.lock';
        if (!is_dir(dirname($lockFile))) mkdir(dirname($lockFile), 0775, true);
        $other = fopen($lockFile, 'c');
        check(flock($other, LOCK_EX | LOCK_NB), 'Cadeado do outro processo');
        same(1, $image->processPendingProfilePhotos($a, 30.0, false), 'Com o cadeado ocupado, o pedido passa a vez');
        flock($other, LOCK_UN);
        fclose($other);

        same(0, $image->processPendingProfilePhotos($a), 'Worker prepara a foto pendente');
        $created[] = $square . $prefix . 'nova.webp';
        $created[] = $original . $prefix . 'nova.webp';
        same(['completo', 'completo'], array_column($rows($a), 'status'), 'Foto marcada como pronta');
        $session->refreshProfilePhoto();
        same($prefix . 'nova.webp', $session->foto_perfil, 'Sessão passa para a foto nova');
        same($prefix . 'nova.webp', $member->get($a)['fotos'][0]['nome_arquivo'], 'Perfil com a foto nova');

        // Foto pendente sem ficheiro: sai do perfil em vez de ficar à espera para sempre.
        $db->runSQL(
            "INSERT INTO fotos_perfil (nome_arquivo, membro_id, ordem, status) VALUES (:name, :id, 5, 'pendente')",
            ['name' => $prefix . 'perdida.jpg', 'id' => $a]
        );
        // Foto antiga com status NULL e sem temporário: continua como estava.
        $db->runSQL(
            'INSERT INTO fotos_perfil (nome_arquivo, membro_id, ordem, status) VALUES (:name, :id, 6, NULL)',
            ['name' => $prefix . 'legado.webp', 'id' => $a]
        );
        same(0, $image->processPendingProfilePhotos($a), 'Sem pendentes depois do worker');
        $statuses = array_column($rows($a), 'status', 'nome_arquivo');
        same('erro', $statuses[$prefix . 'perdida.jpg'], 'Pendente sem ficheiro marcada como erro');
        same(null, $statuses[$prefix . 'legado.webp'], 'Foto antiga sem status não é tocada');
        same(3, count($member->get($a)['fotos']), 'Foto com erro fora do perfil');

        // Remover uma foto pendente que já tinha versão WebP apaga as duas.
        foreach ([$square, $original] as $folder) {
            file_put_contents($folder . $prefix . 'meio.webp', 'x');
            $created[] = $folder . $prefix . 'meio.webp';
        }
        $makeTemp($prefix . 'meio.jpg');
        $image->deleteProfileFiles([$prefix . 'meio.jpg']);
        check(!is_file($temp . $prefix . 'meio.jpg'), 'Temporário apagado');
        check(!is_file($square . $prefix . 'meio.webp') && !is_file($original . $prefix . 'meio.webp'), 'Versões WebP apagadas');
        check(is_file(APP_ROOT . '/public/imagens/fotos-perfil/default.webp'), 'Placeholder nunca é apagado');

        // Foto removida enquanto o worker a preparava: não ficam ficheiros órfãos.
        $gone = $makeTemp($prefix . 'removida.jpg');
        $image->createImage($b, $gone, $temp . $gone, 'perfil');
        check(!is_file($square . $prefix . 'removida.webp'), 'Sem ficheiro órfão quando a linha já não existe');
        $created[] = $square . $prefix . 'removida.webp';
        $created[] = $original . $prefix . 'removida.webp';

        // Só fotos deste membro.
        same(0, $image->processPendingProfilePhotos($b), 'Outro membro sem fotos pendentes');
        same(['completo', 'completo', 'erro', null], array_column($rows($a), 'status'), 'Fotos do membro intactas');
    } finally {
        foreach ([$a, $b] as $id) {
            $created[] = APP_ROOT . '/var/lock/profile-photos-' . hash('sha256', $id) . '.lock';
        }
        foreach ($created as $path) {
            if (is_file($path)) unlink($path);
        }
        foreach ($rows($a) as $row) {
            foreach ([$square, $original, $temp] as $folder) {
                $path = $folder . basename((string) $row['nome_arquivo']);
                if (str_starts_with(basename($path), $prefix) && is_file($path)) unlink($path);
            }
        }
    }
})();
