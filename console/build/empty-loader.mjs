// A loader that gives its module no content, for the one module the console must not run
// (rsbuild.config.ts): twake-icons' Icon/styles.js, which adds a style element to the page with no
// nonce when it is imported, as the content security policy does not let it.
export default function emptyLoader() {
	return '';
}
