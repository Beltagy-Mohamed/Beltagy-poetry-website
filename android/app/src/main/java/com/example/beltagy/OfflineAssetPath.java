package com.example.beltagy;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;

/** Maps the canonical HTTPS site to contained AssetManager paths; invalid or foreign URLs return null. */
public final class OfflineAssetPath {
    private static final String HOST = "beltagy-mohamed.github.io";
    private static final String ROOT = "/Beltagy-poetry-website";
    private static final String PREFIX = ROOT + "/";

    private OfflineAssetPath() {}

    /** Decodes an absolute request URL once; returns a relative asset name or null for invalid/foreign paths. */
    public static String resolve(String url) {
        if (url == null) return null;
        try {
            URI uri = new URI(url);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || !HOST.equalsIgnoreCase(uri.getHost())
                    || uri.getRawUserInfo() != null || (uri.getPort() != -1 && uri.getPort() != 443)) return null;
            String rawPath = uri.getRawPath();
            if (ROOT.equals(rawPath)) return "index.html";
            if (rawPath == null || !rawPath.startsWith(PREFIX)) return null;
            String relative = rawPath.substring(PREFIX.length());
            if (relative.isEmpty()) return "index.html";
            boolean directory = relative.endsWith("/");
            if (directory) relative = relative.substring(0, relative.length() - 1);
            StringBuilder result = new StringBuilder();
            for (String segment : relative.split("/", -1)) {
                String decoded = decodeSegment(segment);
                if (!isSafeSegment(decoded)) return null;
                if (result.length() > 0) result.append('/');
                result.append(decoded);
            }
            if (directory || result.lastIndexOf(".") <= result.lastIndexOf("/")) result.append("/index.html");
            return result.toString();
        } catch (URISyntaxException | CharacterCodingException invalidPath) {
            return null;
        }
    }

    private static String decodeSegment(String segment) throws CharacterCodingException {
        byte[] encoded = segment.getBytes(StandardCharsets.UTF_8);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(encoded.length);
        for (int index = 0; index < encoded.length; index++) {
            if (encoded[index] == '%') {
                // URI parsing has already checked the percent escape's length and hexadecimal digits.
                int high = Character.digit((char) encoded[++index], 16);
                int low = Character.digit((char) encoded[++index], 16);
                bytes.write((high << 4) + low);
            } else {
                bytes.write(encoded[index]);
            }
        }
        return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
    }

    private static boolean isSafeSegment(String segment) {
        if (segment.isEmpty() || segment.equals(".") || segment.equals("..")) return false;
        for (int index = 0; index < segment.length(); index++) {
            char character = segment.charAt(index);
            // Reject encoded separators and second-pass escapes, not just literal dot traversal.
            if (Character.isISOControl(character) || "/\\%?#:".indexOf(character) >= 0) return false;
        }
        return true;
    }
}
