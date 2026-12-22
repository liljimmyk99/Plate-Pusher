package auth

import "strings"

// UnknownDevice labels a session whose user agent says nothing useful.
const UnknownDevice = "Unknown device"

// DeviceLabel turns a user agent into a short label for Settings → Signed-in
// devices, such as "iPhone · Safari" or "Mac · Chrome". Only the label is
// stored; the raw user agent is never stored or logged. userAgent is the
// request's User-Agent header. It returns UnknownDevice when neither the
// device nor the browser is recognised.
func DeviceLabel(userAgent string) string {
	ua := strings.ToLower(userAgent)
	if ua == "" {
		return UnknownDevice
	}
	var device string
	switch {
	case strings.Contains(ua, "iphone"):
		device = "iPhone"
	case strings.Contains(ua, "ipad"):
		device = "iPad"
	case strings.Contains(ua, "android"):
		device = "Android"
	case strings.Contains(ua, "macintosh") || strings.Contains(ua, "mac os x"):
		device = "Mac"
	case strings.Contains(ua, "windows"):
		device = "Windows"
	case strings.Contains(ua, "cros"):
		device = "Chromebook"
	case strings.Contains(ua, "linux"):
		device = "Linux"
	}
	var browser string
	// Order matters: Edge and Opera also say Chrome; Chrome also says Safari;
	// iOS browsers say Safari with their own token.
	switch {
	case strings.Contains(ua, "edg/") || strings.Contains(ua, "edga/") || strings.Contains(ua, "edgios/"):
		browser = "Edge"
	case strings.Contains(ua, "opr/") || strings.Contains(ua, "opera"):
		browser = "Opera"
	case strings.Contains(ua, "firefox/") || strings.Contains(ua, "fxios/"):
		browser = "Firefox"
	case strings.Contains(ua, "chrome/") || strings.Contains(ua, "crios/") || strings.Contains(ua, "chromium/"):
		browser = "Chrome"
	case strings.Contains(ua, "safari/") && strings.Contains(ua, "version/"):
		browser = "Safari"
	case strings.Contains(ua, "curl/"):
		browser = "curl"
	}
	switch {
	case device != "" && browser != "":
		return device + " · " + browser
	case device != "":
		return device
	case browser != "":
		return browser
	}
	return UnknownDevice
}
