use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct WinCertInfo {
    pub thumbprint: String,
    pub subject_name: String,
    pub issuer_name: String,
    pub valid_from: String,
    pub valid_to: String,
}

pub fn decode_hex(hex: &str) -> Result<Vec<u8>, String> {
    let clean: String = hex.chars().filter(|c| !c.is_whitespace()).collect();
    if clean.len() % 2 != 0 {
        return Err("Invalid hex string length".to_string());
    }
    let bytes = clean.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks_exact(2) {
        let hi = hex_nibble(pair[0]).ok_or_else(|| "Invalid hex digit".to_string())?;
        let lo = hex_nibble(pair[1]).ok_or_else(|| "Invalid hex digit".to_string())?;
        out.push((hi << 4) | lo);
    }
    Ok(out)
}

pub fn encode_hex_upper(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn der_encode_length(len: usize) -> Vec<u8> {
    if len < 0x80 {
        vec![len as u8]
    } else if len <= 0xFF {
        vec![0x81, len as u8]
    } else {
        vec![0x82, ((len >> 8) & 0xFF) as u8, (len & 0xFF) as u8]
    }
}

fn der_wrap(tag: u8, content: &[u8]) -> Vec<u8> {
    let len_bytes = der_encode_length(content.len());
    let mut out = Vec::with_capacity(1 + len_bytes.len() + content.len());
    out.push(tag);
    out.extend_from_slice(&len_bytes);
    out.extend_from_slice(content);
    out
}

/// Builds a standards-compliant RFC 3161 `TimeStampReq` DER payload for a 32-byte SHA-256 digest.
pub fn build_rfc3161_request_der(sha256_digest: &[u8]) -> Result<Vec<u8>, String> {
    if sha256_digest.len() != 32 {
        return Err("RFC 3161 timestamp request requires a 32-byte SHA-256 digest.".to_string());
    }
    // AlgorithmIdentifier for SHA-256: SEQUENCE { OID 2.16.840.1.101.3.4.2.1, NULL }
    let sha256_oid = [0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01];
    let alg_id_body = [&sha256_oid[..], &[0x05, 0x00]].concat();
    let alg_id = der_wrap(0x30, &alg_id_body);

    let hashed_msg = der_wrap(0x04, sha256_digest);
    let msg_imprint = der_wrap(0x30, &[alg_id, hashed_msg].concat());

    // INTEGER 1 (version), MessageImprint, BOOLEAN TRUE (certReq)
    let version = [0x02, 0x01, 0x01];
    let cert_req = [0x01, 0x01, 0xFF];
    let req_body = [&version[..], &msg_imprint[..], &cert_req[..]].concat();
    Ok(der_wrap(0x30, &req_body))
}

fn read_der_tlv(data: &[u8], offset: usize) -> Result<(u8, usize, usize), String> {
    if offset + 2 > data.len() {
        return Err("Truncated DER element".to_string());
    }
    let tag = data[offset];
    let first_len = data[offset + 1];
    let (header_len, value_len) = if first_len < 0x80 {
        (2usize, first_len as usize)
    } else {
        let num_octets = (first_len & 0x7F) as usize;
        if num_octets == 0 || num_octets > 4 || offset + 2 + num_octets > data.len() {
            return Err("Invalid DER length encoding".to_string());
        }
        let mut len = 0usize;
        for i in 0..num_octets {
            len = (len << 8) | (data[offset + 2 + i] as usize);
        }
        (2 + num_octets, len)
    };
    let end = offset + header_len + value_len;
    if end > data.len() {
        return Err("DER element exceeds buffer length".to_string());
    }
    Ok((tag, offset + header_len, end))
}

/// Extracts the `TimeStampToken` (`ContentInfo` SEQUENCE) from an RFC 3161 `TimeStampResp`.
pub fn extract_rfc3161_token_der(resp_der: &[u8]) -> Result<Vec<u8>, String> {
    let (outer_tag, body_start, body_end) = read_der_tlv(resp_der, 0)?;
    if outer_tag != 0x30 {
        return Err("Invalid RFC 3161 response: expected outer SEQUENCE".to_string());
    }
    // Element 1: PKIStatusInfo (SEQUENCE)
    let (status_tag, _status_start, status_end) = read_der_tlv(resp_der, body_start)?;
    if status_tag != 0x30 {
        return Err("Invalid RFC 3161 response: missing PKIStatusInfo".to_string());
    }
    // Element 2: TimeStampToken (ContentInfo SEQUENCE)
    if status_end >= body_end {
        return Err("TSA server rejected the timestamp request (no token returned).".to_string());
    }
    let (token_tag, _tok_val_start, tok_end) = read_der_tlv(resp_der, status_end)?;
    if token_tag != 0x30 {
        return Err("Invalid RFC 3161 response: TimeStampToken is not a SEQUENCE".to_string());
    }
    Ok(resp_der[status_end..tok_end].to_vec())
}

#[cfg(windows)]
fn filetime_to_iso_date(ft: windows::Win32::Foundation::FILETIME) -> String {
    let ticks = ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64);
    // Windows FILETIME epoch: 1601-01-01; Unix epoch delta in 100ns ticks: 116444736000000000
    const UNIX_EPOCH_DELTA: u64 = 116_444_736_000_000_000;
    if ticks < UNIX_EPOCH_DELTA {
        return "Unknown".to_string();
    }
    let secs = (ticks - UNIX_EPOCH_DELTA) / 10_000_000;
    let days = (secs / 86_400) as i64;
    // Civil calendar conversion (Howard Hinnant algorithm)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", year, m, d)
}

#[cfg(windows)]
struct CertStoreGuard(windows::Win32::Security::Cryptography::HCERTSTORE);

#[cfg(windows)]
impl Drop for CertStoreGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = windows::Win32::Security::Cryptography::CertCloseStore(Some(self.0), 0);
            }
        }
    }
}

#[cfg(windows)]
unsafe fn cert_display_name(
    cert: *const windows::Win32::Security::Cryptography::CERT_CONTEXT,
    issuer: bool,
) -> String {
    use windows::Win32::Security::Cryptography::{
        CertGetNameStringW, CERT_NAME_ISSUER_FLAG, CERT_NAME_SIMPLE_DISPLAY_TYPE,
    };

    let flags = if issuer { CERT_NAME_ISSUER_FLAG } else { 0 };
    let needed = CertGetNameStringW(
        cert,
        CERT_NAME_SIMPLE_DISPLAY_TYPE,
        flags,
        None,
        None,
    );
    if needed <= 1 {
        return "Unknown".to_string();
    }
    let mut buf = vec![0u16; needed as usize];
    CertGetNameStringW(
        cert,
        CERT_NAME_SIMPLE_DISPLAY_TYPE,
        flags,
        None,
        Some(&mut buf),
    );
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

#[tauri::command]
pub async fn list_windows_certificates() -> Result<Vec<WinCertInfo>, String> {
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(|| {
            use windows::core::{HSTRING, PCWSTR};
            use windows::Win32::Security::Cryptography::{
                CertEnumCertificatesInStore, CertGetCertificateContextProperty,
                CertOpenSystemStoreW, CERT_KEY_PROV_INFO_PROP_ID,
                CERT_NCRYPT_KEY_HANDLE_PROP_ID, CERT_SHA1_HASH_PROP_ID,
            };

            let store_name = HSTRING::from("MY");
            let store = unsafe { CertOpenSystemStoreW(None, PCWSTR(store_name.as_ptr())) }
                .map_err(|e| format!("Failed to open Windows Personal Certificate Store: {}", e))?;
            let _guard = CertStoreGuard(store);

            let mut certs = Vec::new();
            let mut prev = std::ptr::null();

            loop {
                let ctx = unsafe { CertEnumCertificatesInStore(store, Some(prev)) };
                if ctx.is_null() {
                    break;
                }
                prev = ctx;

                // Only list certificates that have an associated private key (software or smart card)
                let mut key_size = 0u32;
                let has_capi_key = unsafe {
                    CertGetCertificateContextProperty(
                        ctx,
                        CERT_KEY_PROV_INFO_PROP_ID,
                        None,
                        &mut key_size,
                    )
                }
                .is_ok();
                let mut cng_size = 0u32;
                let has_cng_key = unsafe {
                    CertGetCertificateContextProperty(
                        ctx,
                        CERT_NCRYPT_KEY_HANDLE_PROP_ID,
                        None,
                        &mut cng_size,
                    )
                }
                .is_ok();

                if !has_capi_key && !has_cng_key {
                    continue;
                }

                let mut hash_buf = [0u8; 20];
                let mut hash_len = hash_buf.len() as u32;
                if unsafe {
                    CertGetCertificateContextProperty(
                        ctx,
                        CERT_SHA1_HASH_PROP_ID,
                        Some(hash_buf.as_mut_ptr() as *mut _),
                        &mut hash_len,
                    )
                }
                .is_err()
                {
                    continue;
                }

                let subject_name = unsafe { cert_display_name(ctx, false) };
                let issuer_name = unsafe { cert_display_name(ctx, true) };
                let cert_info = unsafe { (*ctx).pCertInfo };
                let (valid_from, valid_to) = if !cert_info.is_null() {
                    unsafe {
                        (
                            filetime_to_iso_date((*cert_info).NotBefore),
                            filetime_to_iso_date((*cert_info).NotAfter),
                        )
                    }
                } else {
                    ("Unknown".to_string(), "Unknown".to_string())
                };

                certs.push(WinCertInfo {
                    thumbprint: encode_hex_upper(&hash_buf[..hash_len as usize]),
                    subject_name,
                    issuer_name,
                    valid_from,
                    valid_to,
                });
            }

            Ok(certs)
        })
        .await
        .map_err(|e| format!("Certificate listing task failed: {}", e))?
    }
}

#[tauri::command]
pub async fn sign_bytes_with_windows_cert(
    thumbprint: String,
    payload_hex: String,
) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        let _ = (thumbprint, payload_hex);
        Err("Windows Certificate Store signing requires Windows 10/11.".to_string())
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            use windows::core::{HSTRING, PSTR, PCWSTR};
            use windows::Win32::Security::Cryptography::{
                CertFindCertificateInStore, CertFreeCertificateContext, CertOpenSystemStoreW,
                CryptSignMessage, szOID_NIST_sha256, CERT_FIND_SHA1_HASH,
                CRYPT_ALGORITHM_IDENTIFIER, CRYPT_INTEGER_BLOB, CRYPT_SIGN_MESSAGE_PARA,
                PKCS_7_ASN_ENCODING, X509_ASN_ENCODING,
            };

            let thumb_bytes = decode_hex(&thumbprint)?;
            if thumb_bytes.len() != 20 {
                return Err("Certificate thumbprint must be a 20-byte SHA-1 hex string.".to_string());
            }
            let payload = decode_hex(&payload_hex)?;

            let store_name = HSTRING::from("MY");
            let store = unsafe { CertOpenSystemStoreW(None, PCWSTR(store_name.as_ptr())) }
                .map_err(|e| format!("Failed to open Windows Certificate Store: {}", e))?;
            let _store_guard = CertStoreGuard(store);

            let hash_blob = CRYPT_INTEGER_BLOB {
                cbData: thumb_bytes.len() as u32,
                pbData: thumb_bytes.as_ptr() as *mut u8,
            };

            let cert_ctx = unsafe {
                CertFindCertificateInStore(
                    store,
                    PKCS_7_ASN_ENCODING | X509_ASN_ENCODING,
                    0,
                    CERT_FIND_SHA1_HASH,
                    Some(&hash_blob as *const _ as *const _),
                    None,
                )
            };
            if cert_ctx.is_null() {
                return Err("Selected certificate was not found in the Windows Personal store.".to_string());
            }

            let mut msg_certs = [cert_ctx];
            let mut sign_para = CRYPT_SIGN_MESSAGE_PARA {
                cbSize: std::mem::size_of::<CRYPT_SIGN_MESSAGE_PARA>() as u32,
                dwMsgEncodingType: (PKCS_7_ASN_ENCODING | X509_ASN_ENCODING).0,
                pSigningCert: cert_ctx,
                HashAlgorithm: CRYPT_ALGORITHM_IDENTIFIER {
                    pszObjId: PSTR(szOID_NIST_sha256.as_ptr() as *mut u8),
                    ..Default::default()
                },
                cMsgCert: 1,
                rgpMsgCert: msg_certs.as_mut_ptr(),
                ..Default::default()
            };

            let data_ptrs = [payload.as_ptr()];
            let data_lens = [payload.len() as u32];
            let mut sig_len = 0u32;

            let size_res = unsafe {
                CryptSignMessage(
                    &mut sign_para,
                    true, // detached PKCS#7 signature
                    1,
                    Some(data_ptrs.as_ptr()),
                    data_lens.as_ptr(),
                    None,
                    &mut sig_len,
                )
            };

            if size_res.is_err() || sig_len == 0 {
                unsafe {
                    let _ = CertFreeCertificateContext(Some(cert_ctx));
                }
                return Err(format!(
                    "Windows CryptoAPI signing initialization failed: {:?}",
                    size_res
                ));
            }

            let mut sig_buf = vec![0u8; sig_len as usize];
            let sign_res = unsafe {
                CryptSignMessage(
                    &mut sign_para,
                    true,
                    1,
                    Some(data_ptrs.as_ptr()),
                    data_lens.as_ptr(),
                    Some(sig_buf.as_mut_ptr()),
                    &mut sig_len,
                )
            };

            unsafe {
                let _ = CertFreeCertificateContext(Some(cert_ctx));
            }

            if sign_res.is_err() {
                return Err(format!("Windows CryptoAPI signing failed: {:?}", sign_res));
            }
            sig_buf.truncate(sig_len as usize);
            Ok(encode_hex_upper(&sig_buf))
        })
        .await
        .map_err(|e| format!("Windows certificate signing task failed: {}", e))?
    }
}

#[cfg(windows)]
struct WinHttpGuard(*mut std::ffi::c_void);

#[cfg(windows)]
impl Drop for WinHttpGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = windows::Win32::Networking::WinHttp::WinHttpCloseHandle(self.0);
            }
        }
    }
}

#[tauri::command]
pub async fn fetch_rfc3161_timestamp(tsa_url: String, digest_hex: String) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        let _ = (tsa_url, digest_hex);
        Err("RFC 3161 timestamping requires Windows.".to_string())
    }
    #[cfg(windows)]
    {
        let trimmed = tsa_url.trim().to_string();
        if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
            return Err("TSA URL must start with http:// or https://".to_string());
        }
        let digest = decode_hex(&digest_hex)?;
        let req_der = build_rfc3161_request_der(&digest)?;

        tauri::async_runtime::spawn_blocking(move || {
            use windows::{
                core::{HSTRING, PCWSTR},
                Win32::Networking::WinHttp::{
                    WinHttpConnect, WinHttpCrackUrl, WinHttpOpen, WinHttpOpenRequest,
                    WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData,
                    WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetTimeouts,
                    URL_COMPONENTS, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE,
                    WINHTTP_INTERNET_SCHEME, WINHTTP_OPEN_REQUEST_FLAGS,
                    WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
                },
            };

            unsafe {
                let url_wide: Vec<u16> = trimmed.encode_utf16().chain(std::iter::once(0)).collect();
                let mut host_buf = vec![0u16; 256];
                let mut path_buf = vec![0u16; 2048];
                let mut comps = URL_COMPONENTS {
                    dwStructSize: std::mem::size_of::<URL_COMPONENTS>() as u32,
                    lpszHostName: windows::core::PWSTR(host_buf.as_mut_ptr()),
                    dwHostNameLength: host_buf.len() as u32,
                    lpszUrlPath: windows::core::PWSTR(path_buf.as_mut_ptr()),
                    dwUrlPathLength: path_buf.len() as u32,
                    ..Default::default()
                };
                WinHttpCrackUrl(&url_wide[..url_wide.len() - 1], 0, &mut comps)
                    .map_err(|e| format!("Invalid TSA URL '{}': {}", trimmed, e))?;

                let host = String::from_utf16_lossy(&host_buf[..comps.dwHostNameLength as usize]);
                let path = String::from_utf16_lossy(&path_buf[..comps.dwUrlPathLength as usize]);
                let is_https = comps.nScheme == WINHTTP_INTERNET_SCHEME(2);
                let port = comps.nPort;

                let ua = HSTRING::from(concat!("SnappyPDF-TSA/", env!("CARGO_PKG_VERSION")));
                let h_session = WinHttpOpen(
                    PCWSTR(ua.as_ptr()),
                    WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                    PCWSTR::null(),
                    PCWSTR::null(),
                    0,
                );
                if h_session.is_null() {
                    return Err("WinHttpOpen failed for TSA request".to_string());
                }
                let session = WinHttpGuard(h_session);
                let _ = WinHttpSetTimeouts(session.0, 10_000, 10_000, 15_000, 15_000);

                let host_h = HSTRING::from(host.as_str());
                let h_connect = WinHttpConnect(session.0, PCWSTR(host_h.as_ptr()), port, 0);
                if h_connect.is_null() {
                    return Err("WinHttpConnect failed for TSA server".to_string());
                }
                let connect = WinHttpGuard(h_connect);

                let verb_h = HSTRING::from("POST");
                let path_h = HSTRING::from(if path.is_empty() { "/" } else { path.as_str() });
                let flags = if is_https {
                    WINHTTP_FLAG_SECURE
                } else {
                    WINHTTP_OPEN_REQUEST_FLAGS(0)
                };
                let h_req = WinHttpOpenRequest(
                    connect.0,
                    PCWSTR(verb_h.as_ptr()),
                    PCWSTR(path_h.as_ptr()),
                    PCWSTR::null(),
                    PCWSTR::null(),
                    std::ptr::null(),
                    flags,
                );
                if h_req.is_null() {
                    return Err("WinHttpOpenRequest failed for TSA request".to_string());
                }
                let req = WinHttpGuard(h_req);

                let headers_wide: Vec<u16> =
                    "Content-Type: application/timestamp-query\r\nAccept: application/timestamp-reply\r\n"
                        .encode_utf16()
                        .collect();
                WinHttpSendRequest(
                    req.0,
                    Some(&headers_wide),
                    Some(req_der.as_ptr() as *const _),
                    req_der.len() as u32,
                    req_der.len() as u32,
                    0,
                )
                .map_err(|e| format!("TSA network request failed: {}", e))?;

                WinHttpReceiveResponse(req.0, std::ptr::null_mut())
                    .map_err(|e| format!("TSA response failed: {}", e))?;

                let mut status_code: u32 = 0;
                let mut status_len: u32 = std::mem::size_of::<u32>() as u32;
                let _ = WinHttpQueryHeaders(
                    req.0,
                    WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                    PCWSTR::null(),
                    Some((&mut status_code as *mut u32) as *mut _),
                    &mut status_len,
                    std::ptr::null_mut(),
                );
                if status_code >= 400 {
                    return Err(format!("TSA server returned HTTP {}", status_code));
                }

                let mut resp_bytes = Vec::new();
                let mut buf = vec![0u8; 16 * 1024];
                loop {
                    let mut avail: u32 = 0;
                    WinHttpQueryDataAvailable(req.0, &mut avail)
                        .map_err(|e| format!("TSA response read interrupted: {}", e))?;
                    if avail == 0 {
                        break;
                    }
                    let to_read = avail.min(buf.len() as u32);
                    let mut read: u32 = 0;
                    WinHttpReadData(req.0, buf.as_mut_ptr() as *mut _, to_read, &mut read)
                        .map_err(|e| format!("TSA read error: {}", e))?;
                    if read == 0 {
                        break;
                    }
                    resp_bytes.extend_from_slice(&buf[..read as usize]);
                    if resp_bytes.len() > 256 * 1024 {
                        return Err("TSA response exceeded maximum size".to_string());
                    }
                }

                let token_der = extract_rfc3161_token_der(&resp_bytes)?;
                Ok(encode_hex_upper(&token_der))
            }
        })
        .await
        .map_err(|e| format!("TSA timestamp task failed: {}", e))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rfc3161_request_and_response_parsing() {
        let digest = [0xABu8; 32];
        let req = build_rfc3161_request_der(&digest).unwrap();
        assert_eq!(req[0], 0x30); // SEQUENCE
        assert!(req.len() > 50);

        // Synthetic TimeStampResp: SEQUENCE { PKIStatusInfo(SEQUENCE { INTEGER 0 }), ContentInfo(SEQUENCE { 0x06, 0x01, 0x01 }) }
        let status_info = der_wrap(0x30, &[0x02, 0x01, 0x00]);
        let fake_token = der_wrap(0x30, &[0x06, 0x01, 0x01]);
        let resp = der_wrap(0x30, &[status_info, fake_token.clone()].concat());

        let extracted = extract_rfc3161_token_der(&resp).unwrap();
        assert_eq!(extracted, fake_token);
    }

    #[test]
    fn test_hex_roundtrip() {
        let src = vec![0x00, 0x1A, 0xFF, 0x42];
        let hex = encode_hex_upper(&src);
        assert_eq!(hex, "001AFF42");
        assert_eq!(decode_hex(&hex).unwrap(), src);
    }
}
