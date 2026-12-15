package com.margot.app;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;

@CapacitorPlugin(name = "MargotShare")
public final class MargotSharePlugin extends Plugin {
    private static final int MAX_IMAGE_BYTES = 6 * 1024 * 1024;
    private static final int MAX_TEXT_LENGTH = 600;

    @PluginMethod
    public void share(PluginCall call) {
        String url = call.getString("url", "");

        if (!url.matches("https://go\\.margot-app\\.com/invite/[a-f0-9]{16}")) {
            call.reject(getContext().getString(R.string.share_invalid));
            return;
        }

        if (getActivity() == null) {
            call.reject(getContext().getString(R.string.share_unavailable));
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                Intent share = new Intent(Intent.ACTION_SEND);

                share.setType("text/plain");
                share.putExtra(Intent.EXTRA_TEXT, url);

                share.putExtra(
                    Intent.EXTRA_TITLE,
                    getContext().getString(R.string.share_title)
                );

                getActivity().startActivity(
                    Intent.createChooser(
                        share,
                        getContext().getString(R.string.share_invitation)
                    )
                );

                // O Android confirma a abertura do menu,
                // não a entrega ao destinatário.
                JSObject result = new JSObject();

                result.put("opened", true);

                call.resolve(result);
            } catch (Exception error) {
                call.reject(
                    getContext().getString(R.string.share_unavailable),
                    error
                );
            }
        });
    }

    /**
     * Partilha a imagem do cartão de convite (PNG gerado na página).
     * target: "instagram" ou "tiktok" abre logo essa app, se estiver instalada; caso contrário, o menu de partilha.
     */
    @PluginMethod
    public void shareImage(PluginCall call) {
        String data = call.getString("image", "");
        String text = call.getString("text", "");
        String target = call.getString("target", "");

        if (getActivity() == null) {
            call.reject(getContext().getString(R.string.share_unavailable));
            return;
        }

        if (data == null || data.isEmpty() || data.length() > MAX_IMAGE_BYTES * 4 / 3 + 8
            || (text != null && text.length() > MAX_TEXT_LENGTH)) {
            call.reject(getContext().getString(R.string.share_invalid));
            return;
        }

        final byte[] bytes;

        try {
            bytes = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException invalid) {
            call.reject(getContext().getString(R.string.share_invalid));
            return;
        }

        if (!isPng(bytes)) {
            call.reject(getContext().getString(R.string.share_invalid));
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                File folder = new File(getContext().getCacheDir(), "margot-share");

                if (!folder.isDirectory() && !folder.mkdirs()) {
                    throw new IllegalStateException("cache");
                }

                File file = new File(folder, "convite-margot.png");

                try (FileOutputStream output = new FileOutputStream(file, false)) {
                    output.write(bytes);
                }

                Uri uri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    file
                );

                Intent share = new Intent(Intent.ACTION_SEND);

                share.setType("image/png");
                share.putExtra(Intent.EXTRA_STREAM, uri);
                share.setClipData(ClipData.newRawUri("", uri));
                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                if (text != null && !text.isEmpty()) {
                    share.putExtra(Intent.EXTRA_TEXT, text);
                }

                share.putExtra(Intent.EXTRA_TITLE, getContext().getString(R.string.share_title));

                String opened = null;

                for (String app : packagesFor(target)) {
                    try {
                        Intent direct = new Intent(share);

                        direct.setPackage(app);
                        getActivity().startActivity(direct);
                        opened = target;
                        break;
                    } catch (ActivityNotFoundException notInstalled) {
                        // Tenta o pacote seguinte ou o menu de partilha.
                    }
                }

                if (opened == null) {
                    getActivity().startActivity(
                        Intent.createChooser(share, getContext().getString(R.string.share_invitation))
                    );

                    opened = "chooser";
                }

                JSObject result = new JSObject();

                result.put("opened", true);
                result.put("target", opened);

                call.resolve(result);
            } catch (Exception error) {
                call.reject(getContext().getString(R.string.share_unavailable), error);
            }
        });
    }

    private static String[] packagesFor(String target) {
        if ("instagram".equals(target)) {
            return new String[] { "com.instagram.android" };
        }

        if ("tiktok".equals(target)) {
            return new String[] { "com.zhiliaoapp.musically", "com.ss.android.ugc.trill" };
        }

        return new String[0];
    }

    private static boolean isPng(byte[] bytes) {
        return bytes != null
            && bytes.length > 8
            && bytes.length <= MAX_IMAGE_BYTES
            && (bytes[0] & 0xff) == 0x89
            && bytes[1] == 'P'
            && bytes[2] == 'N'
            && bytes[3] == 'G';
    }
}
