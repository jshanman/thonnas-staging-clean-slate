# Universal Links Configuration

This directory contains configuration files for Android App Links and iOS Universal Links. These files enable deep linking from the mobile apps to open directly instead of going through a browser.

## Files

### `assetlinks.json` (Android App Links)

This file enables Android App Links for the mobile app.

**Current Values:**
- **Package Name**: `com.example.mobile_app` (from `mobile/android/app/build.gradle.kts`)
- **SHA256 Fingerprint**: `REPLACE_WITH_YOUR_RELEASE_KEY_SHA256_FINGERPRINT` ⚠️ **MUST UPDATE**

**How to Get Your SHA256 Fingerprint:**

1. **For Debug Builds** (development/testing):
   ```bash
   cd mobile/android
   keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
   ```

2. **For Release Builds** (production):
   ```bash
   keytool -list -v -keystore your-release-key.keystore -alias your-key-alias
   ```

3. Look for the `SHA256` fingerprint in the output (format: `XX:XX:XX:...`)

4. Replace `REPLACE_WITH_YOUR_RELEASE_KEY_SHA256_FINGERPRINT` with your fingerprint

**Testing:**
- After deploying, verify at: `https://yourdomain.com/.well-known/assetlinks.json`
- Google provides a testing tool: https://developers.google.com/digital-asset-links/tools/generator

---

### `apple-app-site-association` (iOS Universal Links)

This file enables iOS Universal Links for the mobile app.

**Current Values:**
- **Bundle ID**: `com.example.mobileApp` (from `mobile/ios/Runner.xcodeproj/project.pbxproj`)
- **Team ID**: `REPLACE_WITH_TEAM_ID` ⚠️ **MUST UPDATE**
- **Paths**: `/reset-password` and `/reset-password/*`

**How to Get Your Team ID:**

1. Sign in to https://developer.apple.com/account
2. Go to "Membership" section
3. Your Team ID is displayed (format: `XXXXXXXXXX` - 10 alphanumeric characters)
4. Replace both instances of `REPLACE_WITH_TEAM_ID` with your actual Team ID

**File Format:**
- ⚠️ **No `.json` extension** - the file must be named exactly `apple-app-site-association`
- Must be served with `Content-Type: application/json` header
- Must be served over HTTPS
- Should be cached (recommended: 24 hours)

**Testing:**
- After deploying, verify at: `https://yourdomain.com/.well-known/apple-app-site-association`
- Apple provides a testing tool: https://search.developer.apple.com/appsearch-validation-tool/

---

## Deployment Requirements

### Web Server Configuration

Both files must be:
1. **Accessible over HTTPS** (required)
2. **No redirects** - must respond with 200 OK directly
3. **Correct Content-Type**: `application/json`
4. **No authentication required** - publicly accessible

### Nginx Configuration Example

```nginx
location /.well-known/ {
    add_header Content-Type application/json;
    add_header Cache-Control "public, max-age=86400";
    try_files $uri =404;
}
```

### Angular Deployment

The Angular build automatically copies these files to `dist/web-app/.well-known/`:

```bash
npm run build
# Files will be in: dist/web-app/.well-known/
```

---

## Testing Deep Links

### Android Testing

1. **Using ADB** (Android Device/Emulator):
   ```bash
   adb shell am start -a android.intent.action.VIEW \
     -d "https://yourdomain.com/reset-password?token=test123"
   ```

2. **Expected Behavior**:
   - App is installed → Opens app directly
   - App not installed → Opens browser

3. **Debug Verification**:
   ```bash
   adb shell dumpsys package d
   # Look for your domain in the output
   ```

### iOS Testing

1. **Using Safari on iOS Device**:
   - Navigate to `https://yourdomain.com/reset-password?token=test123`
   - Tap the link
   - Should see "Open in [Your App]" banner

2. **Using Notes App**:
   - Type the full URL: `https://yourdomain.com/reset-password?token=test123`
   - Tap the link
   - Should open app directly

3. **Using iMessage**:
   - Send the URL to yourself
   - Tap the link

---

## Quick Testing with Emulators/Simulators

**⚠️ Important:** Universal links (HTTPS URLs) **will NOT work** with localhost or IP addresses like `10.0.2.2` in emulators. They require:
- Real HTTPS domain
- Domain verification via `.well-known` files
- Proper DNS resolution

For **development testing in emulators**, use the custom scheme fallback:

### Android Emulator - Custom Scheme Testing ⭐

The app is configured with a custom scheme fallback: `thonnas://`

**Quick Test Command:**
```bash
# Test password reset with token
adb shell am start -a android.intent.action.VIEW \
  -d "thonnas://reset-password?token=test123abc456def"

# Test password reset without token (should redirect to forgot password)
adb shell am start -a android.intent.action.VIEW \
  -d "thonnas://reset-password"

# Test forgot password screen
adb shell am start -a android.intent.action.VIEW \
  -d "thonnas://forgot-password"
```

**Expected Behavior:**
- ✅ App opens immediately
- ✅ Navigates to the reset password screen with token
- ✅ No browser prompt or delay
- ✅ Works without HTTPS or domain verification

**What This Tests:**
- Deep link routing in `DeepLinkService`
- Token extraction from URL parameters
- Navigation to reset password screen
- Error handling for invalid/missing tokens

### iOS Simulator - Custom Scheme Testing ⭐

The app is configured with a custom scheme fallback: `thonnas://`

**Quick Test Command:**
```bash
# Test password reset with token
xcrun simctl openurl booted "thonnas://reset-password?token=test123abc456def"

# Test password reset without token (should redirect to forgot password)
xcrun simctl openurl booted "thonnas://reset-password"

# Test forgot password screen
xcrun simctl openurl booted "thonnas://forgot-password"
```

**Alternative - Using Safari in Simulator:**
1. Open Safari in the iOS simulator
2. Type in the address bar: `thonnas://reset-password?token=test123`
3. Tap "Go"
4. Should prompt "Open in [App Name]?" → Tap "Open"

**Expected Behavior:**
- ✅ App opens with prompt "Open in [App Name]?"
- ✅ After tapping "Open", navigates to reset password screen
- ✅ Works without HTTPS or domain verification

**What This Tests:**
- Deep link routing in `DeepLinkService`
- Token extraction from URL parameters  
- Navigation to reset password screen
- Error handling for invalid/missing tokens

### Why Use Custom Scheme for Development?

**Pros:**
- ✅ Works immediately in emulators/simulators
- ✅ No domain or HTTPS setup required
- ✅ Perfect for rapid development iteration
- ✅ Tests the actual deep linking logic
- ✅ No network or DNS dependencies

**Cons:**
- ⚠️ Always shows "Open in app?" prompt (unlike universal links)
- ⚠️ Not the production user experience
- ⚠️ Can't test domain verification
- ⚠️ Doesn't test graceful fallback to web

### Testing Universal Links (HTTPS) in Emulators

To test the **actual** universal links (HTTPS URLs) during development, you need:

**Option 1: Use ngrok (Recommended)**
```bash
# 1. Install ngrok: https://ngrok.com/
# 2. Start your web server
npm start  # in web/ directory

# 3. In another terminal
ngrok http 4200

# 4. Update AndroidManifest.xml and Info.plist with ngrok URL
# 5. Update .well-known files with debug keystore fingerprint
# 6. Rebuild and install apps
# 7. Open ngrok URL in Chrome: https://abc123.ngrok-free.app/reset-password?token=test
```

**Option 2: Use Local HTTPS Domain**
- Requires custom domain setup in hosts file
- Requires SSL certificate generation (mkcert)
- More complex, usually not worth it for development

**Option 3: Wait for Production/Staging**
- Deploy to actual HTTPS domain
- Test with real universal links
- Most reliable but slower iteration

**For Day-to-Day Development:** Stick with the custom scheme (`thonnas://`) commands above!

---

## Production Checklist

Before deploying to production:

### Android
- [ ] Update SHA256 fingerprint with **release** keystore fingerprint
- [ ] Verify package name matches your production app: `com.example.mobile_app`
- [ ] Test with production domain
- [ ] Verify file is accessible: `curl https://yourdomain.com/.well-known/assetlinks.json`

### iOS  
- [ ] Update Team ID from Apple Developer account
- [ ] Update bundle ID if different in production: `com.example.mobileApp`
- [ ] Verify file has no `.json` extension
- [ ] Test with production domain
- [ ] Verify file is accessible: `curl https://yourdomain.com/.well-known/apple-app-site-association`
- [ ] Enable "Associated Domains" capability in Xcode
- [ ] Add `applinks:yourdomain.com` to Associated Domains

### Both Platforms
- [ ] HTTPS is enabled on production domain
- [ ] No redirects from www to non-www (or vice versa) for `.well-known` paths
- [ ] Files return `Content-Type: application/json` header
- [ ] DNS is properly configured
- [ ] Test on actual devices (not just emulators)

---

## Troubleshooting

### Android Not Working

1. **Check if domain is verified**:
   ```bash
   adb shell pm get-app-links com.example.mobile_app
   ```

2. **Clear app data and reinstall**:
   ```bash
   adb shell pm clear com.example.mobile_app
   adb install -r mobile/build/app/outputs/flutter-apk/app-release.apk
   ```

3. **Verify JSON is valid**:
   - Use https://jsonlint.com/
   - Check for trailing commas, missing quotes

### iOS Not Working

1. **Check system logs on device**:
   - Connect device to Mac
   - Open Console app
   - Filter for "swcd" (Shared Web Credentials Daemon)
   - Look for errors related to your domain

2. **Verify Associated Domains**:
   - In Xcode, check Signing & Capabilities
   - Should show: `applinks:yourdomain.com`

3. **Clear app and reinstall**:
   ```bash
   # Delete app from device
   # Reinstall from Xcode
   ```

4. **Common Issues**:
   - File has `.json` extension (remove it!)
   - Team ID is incorrect
   - Associated Domains not enabled in Xcode
   - CDN/proxy stripping JSON content-type

---

## Additional Resources

### Android
- [Official Android App Links Guide](https://developer.android.com/training/app-links)
- [App Links Assistant in Android Studio](https://developer.android.com/studio/write/app-link-indexing)
- [Testing Tool](https://developers.google.com/digital-asset-links/tools/generator)

### iOS
- [Official Universal Links Guide](https://developer.apple.com/ios/universal-links/)
- [Supporting Universal Links](https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app)
- [Testing Tool](https://search.developer.apple.com/appsearch-validation-tool/)

### Flutter/Dart
- [app_links package documentation](https://pub.dev/packages/app_links)
- [Deep Linking Guide](https://docs.flutter.dev/ui/navigation/deep-linking)


