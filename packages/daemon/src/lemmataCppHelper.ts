export const LEMMATA_HPP = String.raw`#pragma once

#include <array>
#include <cctype>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <map>
#include <optional>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

namespace lemmata {


class Json;

namespace detail {
template <class T>
struct is_vector : std::false_type {};
template <class T, class A>
struct is_vector<std::vector<T, A>> : std::true_type {};
}

class Json {
 public:
  using Array = std::vector<Json>;
  using Object = std::map<std::string, Json>;

  Json() : v_(nullptr) {}
  Json(std::nullptr_t) : v_(nullptr) {}
  Json(bool b) : v_(b) {}
  template <class T, std::enable_if_t<std::is_integral_v<T> && !std::is_same_v<T, bool>, int> = 0>
  Json(T n) : v_(static_cast<std::int64_t>(n)) {}
  template <class T, std::enable_if_t<std::is_floating_point_v<T>, int> = 0>
  Json(T x) : v_(static_cast<double>(x)) {}
  Json(const char* s) : v_(std::string(s)) {}
  Json(std::string s) : v_(std::move(s)) {}
  Json(std::string_view s) : v_(std::string(s)) {}
  Json(Array a) : v_(std::move(a)) {}
  Json(Object o) : v_(std::move(o)) {}
  template <class T>
  Json(const std::vector<T>& xs) : v_(Array(xs.begin(), xs.end())) {}
  template <class K, class V>
  Json(const std::map<K, V>& m) : v_(Object()) {
    for (const auto& [k, v] : m) {
      if constexpr (std::is_convertible_v<K, std::string>) {
        as_object()[std::string(k)] = Json(v);
      } else {
        as_object()[std::to_string(k)] = Json(v);
      }
    }
  }

  static Json array() { return Json(Array()); }
  static Json object() { return Json(Object()); }

  bool is_null() const { return std::holds_alternative<std::nullptr_t>(v_); }
  bool is_bool() const { return std::holds_alternative<bool>(v_); }
  bool is_int() const { return std::holds_alternative<std::int64_t>(v_); }
  bool is_number() const { return is_int() || std::holds_alternative<double>(v_); }
  bool is_string() const { return std::holds_alternative<std::string>(v_); }
  bool is_array() const { return std::holds_alternative<Array>(v_); }
  bool is_object() const { return std::holds_alternative<Object>(v_); }

  bool as_bool() const { return expect<bool>("a bool"); }
  std::int64_t as_int() const {
    if (auto d = std::get_if<double>(&v_); d && std::floor(*d) == *d) {
      return static_cast<std::int64_t>(*d);
    }
    return expect<std::int64_t>("an integer");
  }
  double as_double() const {
    if (is_int()) return static_cast<double>(std::get<std::int64_t>(v_));
    return expect<double>("a number");
  }
  const std::string& as_string() const { return expect<std::string>("a string"); }
  const Array& as_array() const { return expect<Array>("an array"); }
  Array& as_array() { return expect<Array>("an array"); }
  const Object& as_object() const { return expect<Object>("an object"); }
  Object& as_object() { return expect<Object>("an object"); }

  template <class T>
  T get() const {
    if constexpr (std::is_same_v<T, Json>) {
      return *this;
    } else if constexpr (std::is_same_v<T, bool>) {
      return as_bool();
    } else if constexpr (std::is_integral_v<T>) {
      return static_cast<T>(as_int());
    } else if constexpr (std::is_floating_point_v<T>) {
      return static_cast<T>(as_double());
    } else if constexpr (std::is_same_v<T, std::string>) {
      return as_string();
    } else if constexpr (detail::is_vector<T>::value) {
      T out;
      for (const auto& item : as_array()) out.push_back(item.get<typename T::value_type>());
      return out;
    } else {
      static_assert(sizeof(T) == 0, "lemmata::Json::get supports bool, numbers, std::string and std::vector");
    }
  }

  Json& operator[](const std::string& key) {
    if (is_null()) v_ = Object();
    return as_object()[key];
  }
  Json& operator[](const char* key) { return (*this)[std::string(key)]; }
  const Json& at(const std::string& key) const {
    auto it = as_object().find(key);
    if (it == as_object().end()) throw std::out_of_range("lemmata::Json has no key \"" + key + "\"");
    return it->second;
  }
  bool contains(const std::string& key) const { return is_object() && as_object().count(key) > 0; }

  Json& operator[](std::size_t i) { return as_array().at(i); }
  const Json& operator[](std::size_t i) const { return as_array().at(i); }
  Json& operator[](int i) { return as_array().at(static_cast<std::size_t>(i)); }
  const Json& operator[](int i) const { return as_array().at(static_cast<std::size_t>(i)); }
  std::size_t size() const {
    if (is_array()) return as_array().size();
    if (is_object()) return as_object().size();
    return 0;
  }
  void push_back(Json value) {
    if (is_null()) v_ = Array();
    as_array().push_back(std::move(value));
  }

  bool operator==(const Json& other) const { return v_ == other.v_; }
  bool operator!=(const Json& other) const { return !(*this == other); }

  std::string dump() const {
    std::string out;
    write(out);
    return out;
  }

  static Json parse(std::string_view text) {
    Parser p{text, 0};
    Json value = p.value();
    p.space();
    if (p.at != text.size()) p.fail("unexpected text after the value");
    return value;
  }

 private:
  std::variant<std::nullptr_t, bool, std::int64_t, double, std::string, Array, Object> v_;

  const char* type_name() const {
    static const char* names[] = {"null", "a bool", "an integer", "a number", "a string", "an array", "an object"};
    return names[v_.index()];
  }
  template <class T>
  const T& expect(const char* what) const {
    if (auto p = std::get_if<T>(&v_)) return *p;
    throw std::runtime_error(std::string("lemmata::Json: expected ") + what + ", got " + type_name());
  }
  template <class T>
  T& expect(const char* what) {
    if (auto p = std::get_if<T>(&v_)) return *p;
    throw std::runtime_error(std::string("lemmata::Json: expected ") + what + ", got " + type_name());
  }

  static void quote(std::string& out, const std::string& s) {
    out += '"';
    for (unsigned char c : s) {
      switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        case '\b': out += "\\b"; break;
        case '\f': out += "\\f"; break;
        default:
          if (c < 0x20) {
            char buf[8];
            std::snprintf(buf, sizeof buf, "\\u%04x", c);
            out += buf;
          } else {
            out += static_cast<char>(c);
          }
      }
    }
    out += '"';
  }

  void write(std::string& out) const {
    switch (v_.index()) {
      case 0: out += "null"; break;
      case 1: out += std::get<bool>(v_) ? "true" : "false"; break;
      case 2: out += std::to_string(std::get<std::int64_t>(v_)); break;
      case 3: {
        double d = std::get<double>(v_);
        if (!std::isfinite(d)) throw std::runtime_error("lemmata::Json: JSON has no NaN or infinity");
        char buf[32];
        std::snprintf(buf, sizeof buf, "%.17g", d);
        out += buf;
        if (!std::strpbrk(buf, ".eE")) out += ".0";
        break;
      }
      case 4: quote(out, std::get<std::string>(v_)); break;
      case 5: {
        out += '[';
        bool first = true;
        for (const auto& item : std::get<Array>(v_)) {
          if (!first) out += ',';
          first = false;
          item.write(out);
        }
        out += ']';
        break;
      }
      case 6: {
        out += '{';
        bool first = true;
        for (const auto& [k, item] : std::get<Object>(v_)) {
          if (!first) out += ',';
          first = false;
          quote(out, k);
          out += ':';
          item.write(out);
        }
        out += '}';
        break;
      }
    }
  }

  struct Parser {
    std::string_view s;
    std::size_t at;

    [[noreturn]] void fail(const char* what) const {
      throw std::runtime_error(std::string("lemmata::Json::parse: ") + what + " at offset " + std::to_string(at));
    }
    void space() {
      while (at < s.size() && (s[at] == ' ' || s[at] == '\n' || s[at] == '\r' || s[at] == '\t')) ++at;
    }
    bool word(std::string_view w) {
      if (s.substr(at, w.size()) != w) return false;
      at += w.size();
      return true;
    }
    Json value() {
      space();
      if (at >= s.size()) fail("unexpected end");
      char c = s[at];
      if (c == '{') {
        ++at;
        Json obj = Json::object();
        space();
        if (at < s.size() && s[at] == '}') return ++at, obj;
        for (;;) {
          space();
          if (at >= s.size() || s[at] != '"') fail("expected a string key");
          std::string key = string();
          space();
          if (at >= s.size() || s[at] != ':') fail("expected ':'");
          ++at;
          obj.as_object()[key] = value();
          space();
          if (at < s.size() && s[at] == ',') { ++at; continue; }
          if (at < s.size() && s[at] == '}') return ++at, obj;
          fail("expected ',' or '}'");
        }
      }
      if (c == '[') {
        ++at;
        Json arr = Json::array();
        space();
        if (at < s.size() && s[at] == ']') return ++at, arr;
        for (;;) {
          arr.as_array().push_back(value());
          space();
          if (at < s.size() && s[at] == ',') { ++at; continue; }
          if (at < s.size() && s[at] == ']') return ++at, arr;
          fail("expected ',' or ']'");
        }
      }
      if (c == '"') return Json(string());
      if (word("true")) return Json(true);
      if (word("false")) return Json(false);
      if (word("null")) return Json();
      return number();
    }
    Json number() {
      std::size_t start = at;
      bool real = false;
      if (at < s.size() && s[at] == '-') ++at;
      while (at < s.size()) {
        char c = s[at];
        if (c >= '0' && c <= '9') { ++at; continue; }
        if (c == '.' || c == 'e' || c == 'E' || c == '+' || (c == '-' && at > start)) { real = true; ++at; continue; }
        break;
      }
      if (at == start) fail("unexpected character");
      std::string text(s.substr(start, at - start));
      char* end = nullptr;
      errno = 0;
      if (!real) {
        long long n = std::strtoll(text.c_str(), &end, 10);
        if (errno == 0 && *end == '\0') return Json(static_cast<std::int64_t>(n));
        errno = 0;
      }
      double d = std::strtod(text.c_str(), &end);
      if (*end != '\0') fail("bad number");
      return Json(d);
    }
    static void utf8(std::string& out, std::uint32_t cp) {
      if (cp < 0x80) {
        out += static_cast<char>(cp);
      } else if (cp < 0x800) {
        out += static_cast<char>(0xC0 | (cp >> 6));
        out += static_cast<char>(0x80 | (cp & 0x3F));
      } else if (cp < 0x10000) {
        out += static_cast<char>(0xE0 | (cp >> 12));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
      } else {
        out += static_cast<char>(0xF0 | (cp >> 18));
        out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
        out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (cp & 0x3F));
      }
    }
    std::uint32_t hex4() {
      if (at + 4 > s.size()) fail("bad \\u escape");
      std::uint32_t cp = 0;
      for (int i = 0; i < 4; ++i) {
        char c = s[at++];
        cp <<= 4;
        if (c >= '0' && c <= '9') cp |= c - '0';
        else if (c >= 'a' && c <= 'f') cp |= c - 'a' + 10;
        else if (c >= 'A' && c <= 'F') cp |= c - 'A' + 10;
        else fail("bad \\u escape");
      }
      return cp;
    }
    std::string string() {
      ++at;
      std::string out;
      while (at < s.size()) {
        char c = s[at++];
        if (c == '"') return out;
        if (c != '\\') { out += c; continue; }
        if (at >= s.size()) break;
        char e = s[at++];
        switch (e) {
          case '"': out += '"'; break;
          case '\\': out += '\\'; break;
          case '/': out += '/'; break;
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'u': {
            std::uint32_t cp = hex4();
            if (cp >= 0xD800 && cp < 0xDC00 && s.substr(at, 2) == "\\u") {
              at += 2;
              std::uint32_t low = hex4();
              cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
            }
            utf8(out, cp);
            break;
          }
          default: fail("bad escape");
        }
      }
      fail("unterminated string");
    }
  };
};


namespace detail {

namespace fs = std::filesystem;

inline std::string sha256(std::string_view data) {
  static const std::uint32_t k[64] = {
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
  std::uint32_t h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  auto rotr = [](std::uint32_t x, int n) { return (x >> n) | (x << (32 - n)); };
  std::string msg(data);
  std::uint64_t bits = static_cast<std::uint64_t>(data.size()) * 8;
  msg += static_cast<char>(0x80);
  while (msg.size() % 64 != 56) msg += '\0';
  for (int i = 7; i >= 0; --i) msg += static_cast<char>((bits >> (i * 8)) & 0xFF);

  for (std::size_t off = 0; off < msg.size(); off += 64) {
    std::uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
      w[i] = 0;
      for (int j = 0; j < 4; ++j) w[i] = (w[i] << 8) | static_cast<unsigned char>(msg[off + i * 4 + j]);
    }
    for (int i = 16; i < 64; ++i) {
      std::uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
      std::uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; ++i) {
      std::uint32_t t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i];
      std::uint32_t t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  char out[65];
  for (int i = 0; i < 8; ++i) std::snprintf(out + i * 8, 9, "%08x", h[i]);
  return std::string(out, 64);
}

inline std::string env(const char* name, const std::string& fallback = "") {
  const char* value = std::getenv(name);
  return value && *value ? std::string(value) : fallback;
}

struct State {
  std::string root = env("LEMMATA_PROJECT_DIR", fs::current_path().string());
  std::string card = env("LEMMATA_CARD_ID", "scratch");
  std::string source_hash = env("LEMMATA_SOURCE_HASH");
  std::string out = env("LEMMATA_OUT");
  std::string params_text = env("LEMMATA_PARAMS", "{}");
  Json params = Json::parse(params_text);
  Json report = Json::parse(R"({"saved":[],"loaded":[],"verified":[],"checkpoint":{"resumed":false,"saved":0}})");

  fs::path artifacts() const { return fs::path(root) / "artifacts"; }

  void flush() const {
    if (out.empty()) return;
    std::ofstream f(fs::path(out) / "lemmata-run.json", std::ios::binary | std::ios::trunc);
    f << report.dump();
  }
};

inline State& state() {
  static State s;
  return s;
}

inline std::string read_file(const fs::path& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f) throw std::runtime_error("lemmata: cannot read " + path.string());
  return std::string(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
}

inline void write_file(const fs::path& path, std::string_view data) {
  fs::create_directories(path.parent_path());
  static std::mt19937_64 rng{std::random_device{}()};
  fs::path tmp = path;
  tmp += "." + std::to_string(rng()) + ".tmp";
  {
    std::ofstream f(tmp, std::ios::binary | std::ios::trunc);
    if (!f) throw std::runtime_error("lemmata: cannot write " + path.string());
    f.write(data.data(), static_cast<std::streamsize>(data.size()));
    if (!f) throw std::runtime_error("lemmata: cannot write " + path.string());
  }
  fs::rename(tmp, path);
}

inline fs::path manifest_path(const std::string& name) {
  bool ok = !name.empty() && name.size() <= 80 && std::isalnum(static_cast<unsigned char>(name[0]));
  for (char c : name) {
    ok = ok && (std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '.' || c == '-');
  }
  if (!ok) throw std::invalid_argument("lemmata: artifact names use letters, digits, _, . and -: \"" + name + "\"");
  return state().artifacts() / (name + ".json");
}

inline Json manifest(const std::string& name) {
  fs::path path = manifest_path(name);
  if (!fs::exists(path)) {
    throw std::runtime_error("lemmata: no artifact \"" + name +
                             "\": list_artifacts shows the saved ones, or run the card that saves it");
  }
  return Json::parse(read_file(path));
}

inline std::string now_iso() {
  std::time_t t = std::time(nullptr);
  std::tm tm{};
#ifdef _WIN32
  gmtime_s(&tm, &t);
#else
  gmtime_r(&t, &tm);
#endif
  char buf[40];
  std::strftime(buf, sizeof buf, "%Y-%m-%dT%H:%M:%S+00:00", &tm);
  return buf;
}

inline bool has_ref(const Json& list, const std::string& name) {
  for (const auto& item : list.as_array()) {
    if (item.at("name").as_string() == name) return true;
  }
  return false;
}

inline Json ref(const std::string& name, const std::string& hash) {
  Json r = Json::object();
  r["name"] = name;
  r["hash"] = hash;
  return r;
}

inline const char* extension(const std::string& format) {
  return format == "json" ? ".json" : format == "raw" ? ".bin" : ".pkl";
}

inline std::string save_data(const std::string& name, std::string_view data, const std::string& format,
                             const std::string& note, Json extra = Json::object()) {
  State& s = state();
  fs::path path = manifest_path(name);
  std::string digest = sha256(data);
  fs::path folder = s.artifacts() / name;
  fs::path file = folder / (digest.substr(0, 16) + extension(format));
  if (!fs::exists(file)) write_file(file, data);

  Json m = Json::object();
  m["name"] = name;
  m["hash"] = digest;
  m["file"] = fs::relative(file, s.artifacts()).generic_string();
  m["format"] = format;
  m["bytes"] = static_cast<std::int64_t>(data.size());
  m["producer"] = s.card;
  m["sourceHash"] = s.source_hash;
  m["params"] = s.params;
  m["inputs"] = s.report["loaded"];
  m["note"] = note.empty() ? Json() : Json(note);
  m["language"] = "cpp";
  m["createdAt"] = now_iso();
  m["verified"] = Json();
  for (const auto& [k, v] : extra.as_object()) m[k] = v;
  write_file(path, m.dump());

  for (const auto& entry : fs::directory_iterator(folder)) {
    auto ext = entry.path().extension();
    if (entry.path() != file && (ext == ".pkl" || ext == ".json" || ext == ".bin")) {
      std::error_code ignored;
      fs::remove(entry.path(), ignored);
    }
  }
  s.report["saved"].push_back(ref(name, digest));
  s.flush();
  return digest;
}

inline std::pair<Json, std::string> load_data(const std::string& name) {
  State& s = state();
  Json m = manifest(name);
  std::string data = read_file(s.artifacts() / m.at("file").as_string());
  if (sha256(data) != m.at("hash").as_string()) {
    throw std::runtime_error("lemmata: artifact \"" + name + "\" is corrupted: its data no longer matches its hash");
  }
  if (m.contains("format") ? m.at("format").as_string() == "pickle" : true) {
    throw std::runtime_error("lemmata: artifact \"" + name +
                             "\" was saved by python with pickle, which C++ cannot read; save it with "
                             "lemmata.save(name, obj, format=\"json\") or format=\"raw\"");
  }
  if (!has_ref(s.report["loaded"], name)) {
    s.report["loaded"].push_back(ref(name, m.at("hash").as_string()));
    s.flush();
  }
  return {std::move(m), std::move(data)};
}

template <class T>
constexpr const char* dtype() {
  if constexpr (std::is_same_v<T, bool>) return "bool";
  else if constexpr (std::is_floating_point_v<T> && sizeof(T) == 4) return "float32";
  else if constexpr (std::is_floating_point_v<T> && sizeof(T) == 8) return "float64";
  else if constexpr (std::is_integral_v<T> && std::is_signed_v<T> && sizeof(T) == 1) return "int8";
  else if constexpr (std::is_integral_v<T> && std::is_signed_v<T> && sizeof(T) == 2) return "int16";
  else if constexpr (std::is_integral_v<T> && std::is_signed_v<T> && sizeof(T) == 4) return "int32";
  else if constexpr (std::is_integral_v<T> && std::is_signed_v<T> && sizeof(T) == 8) return "int64";
  else if constexpr (std::is_integral_v<T> && sizeof(T) == 1) return "uint8";
  else if constexpr (std::is_integral_v<T> && sizeof(T) == 2) return "uint16";
  else if constexpr (std::is_integral_v<T> && sizeof(T) == 4) return "uint32";
  else if constexpr (std::is_integral_v<T> && sizeof(T) == 8) return "uint64";
  else return nullptr;
}

inline fs::path checkpoint_path(const std::string& key, const char* ext) {
  State& s = state();
  std::string digest = sha256(s.source_hash + "\n" + s.params_text + "\n" + key);
  return fs::path(s.root) / ".lemmata" / "checkpoints" / s.card / ("cpp-" + digest.substr(0, 16) + ext);
}

inline void checkpoint_data(std::string_view data, const std::string& key, const char* ext) {
  write_file(checkpoint_path(key, ext), data);
  State& s = state();
  s.report["checkpoint"]["saved"] = s.report["checkpoint"]["saved"].as_int() + 1;
  s.flush();
}

inline std::optional<std::string> resume_data(const std::string& key, const char* ext) {
  fs::path path = checkpoint_path(key, ext);
  if (!fs::exists(path)) return std::nullopt;
  std::string data = read_file(path);
  State& s = state();
  if (!s.report["checkpoint"]["resumed"].as_bool()) {
    std::fprintf(stderr, "lemmata: resumed from checkpoint\n");
  }
  s.report["checkpoint"]["resumed"] = true;
  s.flush();
  return data;
}

}


inline Json params() { return detail::state().params; }

template <class T>
T param(const std::string& name, T fallback) {
  const Json& p = detail::state().params;
  return p.contains(name) ? p.at(name).get<T>() : fallback;
}
inline std::string param(const std::string& name, const char* fallback) {
  return param<std::string>(name, std::string(fallback));
}


template <class T>
std::string bytes_of(const std::vector<T>& xs) {
  static_assert(std::is_trivially_copyable_v<T>, "bytes_of needs trivially copyable elements");
  return std::string(reinterpret_cast<const char*>(xs.data()), xs.size() * sizeof(T));
}

template <class T>
std::vector<T> vector_from(std::string_view bytes) {
  static_assert(std::is_trivially_copyable_v<T>, "vector_from needs trivially copyable elements");
  if (bytes.size() % sizeof(T) != 0) {
    throw std::runtime_error("lemmata: " + std::to_string(bytes.size()) + " bytes do not divide into elements of " +
                             std::to_string(sizeof(T)) + " bytes");
  }
  std::vector<T> xs(bytes.size() / sizeof(T));
  if (!bytes.empty()) std::memcpy(xs.data(), bytes.data(), bytes.size());
  return xs;
}


inline void checkpoint(const Json& state, const std::string& key = "") {
  detail::checkpoint_data(state.dump(), key, ".json");
}

inline Json resume(Json fallback = Json(), const std::string& key = "") {
  auto data = detail::resume_data(key, ".json");
  return data ? Json::parse(*data) : std::move(fallback);
}

inline void checkpoint_bytes(std::string_view data, const std::string& key = "") {
  detail::checkpoint_data(data, key, ".bin");
}

inline std::optional<std::string> resume_bytes(const std::string& key = "") {
  return detail::resume_data(key, ".bin");
}

inline void clear_checkpoint(const std::string& key = "") {
  std::error_code ignored;
  std::filesystem::remove(detail::checkpoint_path(key, ".json"), ignored);
  std::filesystem::remove(detail::checkpoint_path(key, ".bin"), ignored);
}


inline std::string save(const std::string& name, const Json& value, const std::string& note = "") {
  return detail::save_data(name, value.dump(), "json", note);
}

inline std::string save_bytes(const std::string& name, std::string_view data, const std::string& note = "") {
  return detail::save_data(name, data, "raw", note);
}

template <class T>
std::string save_vector(const std::string& name, const std::vector<T>& xs, const std::string& note = "") {
  static_assert(detail::dtype<T>() != nullptr, "save_vector takes a vector of bool, integers or floating point");
  Json extra = Json::object();
  extra["dtype"] = detail::dtype<T>();
  extra["shape"] = Json(std::vector<std::int64_t>{static_cast<std::int64_t>(xs.size())});
  if constexpr (std::is_same_v<T, bool>) {
    std::string data;
    for (bool b : xs) data += static_cast<char>(b ? 1 : 0);
    return detail::save_data(name, data, "raw", note, extra);
  } else {
    return detail::save_data(name, bytes_of(xs), "raw", note, extra);
  }
}

inline Json load(const std::string& name) {
  auto [m, data] = detail::load_data(name);
  if (m.at("format").as_string() != "json") {
    throw std::runtime_error("lemmata: artifact \"" + name + "\" is " + m.at("format").as_string() +
                             ", not json: read it with load_bytes or load_vector");
  }
  return Json::parse(data);
}

inline std::string load_bytes(const std::string& name) { return detail::load_data(name).second; }

template <class T>
std::vector<T> load_vector(const std::string& name) {
  auto [m, data] = detail::load_data(name);
  const char* want = detail::dtype<T>();
  if (m.contains("dtype") && want && m.at("dtype").as_string() != want) {
    throw std::runtime_error("lemmata: artifact \"" + name + "\" holds " + m.at("dtype").as_string() +
                             ", not " + want);
  }
  if constexpr (std::is_same_v<T, bool>) {
    std::vector<bool> xs;
    for (char c : data) xs.push_back(c != 0);
    return xs;
  } else {
    return vector_from<T>(data);
  }
}

inline Json info(const std::string& name) { return detail::manifest(name); }

inline void verify(const std::string& name) {
  Json m = detail::manifest(name);
  auto& s = detail::state();
  s.report["verified"].push_back(detail::ref(name, m.at("hash").as_string()));
  s.flush();
}

}
`;
