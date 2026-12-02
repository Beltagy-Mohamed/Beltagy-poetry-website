import com.example.beltagy.OfflineAssetPath;
import java.util.Objects;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Iterator;
import java.util.stream.Stream;

/** JVM contract checks for the same path resolver called by the Android interceptor. */
public final class OfflineAssetPathTest {
    private static final String BASE = "https://beltagy-mohamed.github.io/Beltagy-poetry-website/";
    private static int checks;

    private static void expect(String behavior, String expected, String url) {
        String actual = OfflineAssetPath.resolve(url);
        if (!Objects.equals(expected, actual)) {
            throw new AssertionError(behavior + ": expected <" + expected + "> but got <" + actual + ">");
        }
        checks++;
    }

    public static void main(String[] args) throws Exception {
        expect("decodes encoded Arabic directory once", "poetry/قصيدة/index.html", BASE + "poetry/%D9%82%D8%B5%D9%8A%D8%AF%D8%A9/");
        expect("literal Arabic directory", "poetry/قصيدة/index.html", BASE + "poetry/قصيدة/");
        expect("homepage", "index.html", BASE);
        expect("homepage without trailing slash", "index.html", BASE.substring(0, BASE.length() - 1));
        expect("ignores query and fragment", "poetry/قصيدة/index.html", BASE + "poetry/قصيدة/?q=%2e%2e#x");
        expect("stylesheet", "css/main.css", BASE + "css/main.css?v=1");
        expect("literal plus is not a space", "images/a+b.png", BASE + "images/a+b.png");
        expect("encoded space", "images/a b.png", BASE + "images/a%20b.png");
        expect("extensionless Hugo detail", "poetry/قصيدة/index.html", BASE + "poetry/قصيدة");
        expect("case-insensitive DNS", "index.html", BASE.replace("beltagy-mohamed", "BELTAGY-MOHAMED"));
        expect("explicit HTTPS port", "index.html", BASE.replace(".io/", ".io:443/"));
        String[] rejected = {
            "http://beltagy-mohamed.github.io/Beltagy-poetry-website/",
            "https://beltagy-mohamed.github.io.evil.test/Beltagy-poetry-website/",
            "https://evil.test/Beltagy-poetry-website/",
            "https://beltagy-mohamed.github.io/other/",
            "https://beltagy-mohamed.github.io/Beltagy-poetry-website-evil/",
            "https://beltagy-mohamed.github.io:444/Beltagy-poetry-website/",
            "https://user@beltagy-mohamed.github.io/Beltagy-poetry-website/",
            BASE + "../secret", BASE + "%2e%2e/secret", BASE + "poetry/../../secret",
            BASE + "./secret", BASE + "a/%2E/secret", BASE + "a/%2e%2E/secret",
            BASE + "a%2f..%2fsecret", BASE + "a%5c..%5csecret", BASE + "a\\..\\secret",
            BASE + "a//secret", BASE + "/secret", BASE + "%00secret",
            BASE + "%0asecret", BASE + "%7fsecret", BASE + "%C2%85secret", BASE + "%C2%9Fsecret",
            BASE + "a:b", BASE + "a%3Ab", BASE + "%ZZ", BASE + "%",
            BASE + "%C3%28", BASE + "%C0%AF", BASE + "%ED%A0%80",
            BASE + "%252e%252e/secret", BASE + "a%252fb", BASE + "a%253fb",
            BASE + "a%3fb", BASE + "a%23b", "not a uri", "", null
        };
        for (String url : rejected) expect("rejects invalid or noncontained URL " + url, null, url);
        System.out.println("OfflineAssetPath: " + checks + " behavior checks passed");
        if (args.length > 0) checkGeneratedFiles(Paths.get(args[0]));
    }

    private static void checkGeneratedFiles(Path root) throws Exception {
        int before = checks;
        try (Stream<Path> files = Files.walk(root)) {
            Iterator<Path> iterator = files.filter(Files::isRegularFile).iterator();
            while (iterator.hasNext()) {
                String relative = root.relativize(iterator.next()).toString().replace('\\', '/');
                URI literal = new URI(BASE + relative);
                expect("literal bundled file " + relative, relative, literal.toString());
                expect("encoded bundled file " + relative, relative, literal.toASCIIString());
                if (relative.endsWith("index.html")) {
                    String directoryUrl = literal.toString().substring(0, literal.toString().length() - "index.html".length());
                    expect("bundled directory route " + relative, relative, directoryUrl);
                }
            }
        }
        System.out.println("OfflineAssetPath: " + (checks - before) + " generated-file route checks passed");
    }
}
