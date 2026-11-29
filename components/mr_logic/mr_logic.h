// The ESPHome side of the logic engine: binds the core (logic_core.h) to this
// board's sensors, masts, turnouts, switch and other boards' topics, talks to
// JMRI and other boards over MQTT, and runs a scan every 100 ms. Spec: "The
// component (Spike A)" and "Generated YAML (shape)" in docs/field-logic-spec.md.
#pragma once

#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "esphome/components/binary_sensor/binary_sensor.h"
#include "esphome/components/switch/switch.h"
#include "esphome/components/text/text.h"
#include "esphome/components/text_sensor/text_sensor.h"
#include "esphome/core/component.h"

#include "logic_core.h"
#include "logic_table.h"

namespace esphome::mr_logic {

class MrLogicComponent : public Component {
 public:
  void set_table(const char *table) { this->table_ = table; }
  void set_board(const std::string &board) { this->board_ = board; }
  void set_topic_prefix(const std::string &prefix) { this->prefix_ = prefix; }
  void set_version(const std::string &version) { this->version_ = version; }
  void set_logic_switch(switch_::Switch *sw) { this->switch_ = sw; }
  // The Auto/Manual switch (on is Auto), on the web page, on MQTT as a JMRI
  // light and on an optional fascia toggle. Without one, the engine is in Auto.
  void set_auto_switch(switch_::Switch *sw) { this->auto_switch_ = sw; }
  // A rule button: its pin's binary sensor (pressed is on), or nullptr for one
  // on the web page only. press() is the web page's button: a press and release.
  void add_button(const std::string &name, binary_sensor::BinarySensor *sensor);
  void press(const std::string &button);
  // A switch on the fascia (on is on) and a lamp, a GPIO switch (TP 7). A
  // flashing lamp blinks twice a second.
  void add_switch(const std::string &name, binary_sensor::BinarySensor *sensor);
  void add_lamp(const std::string &name, switch_::Switch *output);

  // expander: the sensor's MCP23017 hub, or nullptr. A hub that has failed or
  // warns makes the sensor read occupied (spec, More sensor pins).
  void add_sensor(const std::string &name, binary_sensor::BinarySensor *sensor, Component *expander);
  // set(index): writes the mast's aspect global and runs its show script.
  // jmri: the mast's mqtt_subscribe text sensor, or nullptr.
  void add_mast(const std::string &name, std::function<void(int)> set, text_sensor::TextSensor *jmri);
  // position(): "closed", "thrown" or "moving". lock(on): the field lock.
  // remote_locked(): the Lock topic's flag (or empty). resync(): runs the
  // latch script so a toggle-switch turnout matches its switch (or empty).
  // panel(on): the lock that lets only its own buttons through (or empty).
  void add_turnout(const std::string &name, std::function<const char *()> position, std::function<void(bool)> lock,
                   std::function<bool()> remote_locked, std::function<void()> resync,
                   std::function<void(bool)> panel = std::function<void(bool)>());
  void add_remote_board(const std::string &board, text_sensor::TextSensor *online);
  void add_remote_sensor(const std::string &board, const std::string &name, bool block, text_sensor::TextSensor *state);
  void add_remote_turnout(const std::string &board, const std::string &name, text_sensor::TextSensor *thrown,
                          text_sensor::TextSensor *moving);
  void add_remote_mast(const std::string &board, const std::string &name, text_sensor::TextSensor *state);

  // A plant end (spec, Plant ends). link: the Link text entity, saved across
  // reboots; every change of link, from the page, the Link topic or pairing,
  // goes through it. led and state: optional. All its MQTT topics are exact.
  void add_end(const std::string &name, text::Text *link, switch_::Switch *led, text_sensor::TextSensor *state);
  // A press of an end's Pair button or pin.
  void pair(const std::string &end);

  // A press of a resource's Release button (spec, Manual release).
  void release(const std::string &resource);
  // A press of a route's Release button: frees everything its group holds.
  void release_group(const std::string &group);
  // True once the start-up scan has run: the toggle-switch boot moves wait for it.
  bool started() const { return this->engine_ != nullptr; }
  bool logic_on() const { return this->engine_ ? this->engine_->logic_on() : this->want_logic_(); }

  void setup() override;
  void loop() override;
  void dump_config() override;
  // After the sensors, scripts and switch it reads.
  float get_setup_priority() const override { return setup_priority::DATA; }

 protected:
  struct SensorBinding {
    std::string name;
    binary_sensor::BinarySensor *sensor;
    Component *expander;
    int8_t fed;  // what the engine was last told: -1 nothing yet
    bool expander_bad;
  };
  struct MastBinding {
    std::string name;
    std::function<void(int)> set;
    std::vector<std::string> aspects;
    int stop{-2};
    std::string shown;
  };
  struct TurnoutBinding {
    std::string name;
    std::function<const char *()> position;
    std::function<void(bool)> lock;
    std::function<bool()> remote_locked;
    std::function<void()> resync;
    std::string last;
    int8_t last_remote{-1};
    std::function<void(bool)> panel;
  };
  struct SwitchBinding {
    std::string name;
    binary_sensor::BinarySensor *sensor;
  };
  struct LampBinding {
    std::string name;
    switch_::Switch *output;
    std::string light;  // "off", "on" or "flash"
  };
  struct RemoteTurnout {
    std::string board, name;
    text_sensor::TextSensor *thrown, *moving;
  };
  // Remote bindings, kept so the start-up scan sees what has already arrived.
  struct RemoteBoard {
    std::string board;
    text_sensor::TextSensor *online;
  };
  struct RemoteSensor {
    std::string board, name;
    bool block;
    text_sensor::TextSensor *state;
  };
  struct RemoteMast {
    std::string board, name;
    text_sensor::TextSensor *state;
  };
  // A plant end's binding. listens: the topics its current link needs.
  struct Listen {
    std::string topic;
    uint8_t kind;  // Event::END_ONLINE, END_THEIR_LINK, END_BLOCK or END_MAST
    int32_t track;
  };
  struct EndBinding {
    std::string name;
    text::Text *link;
    switch_::Switch *led;
    text_sensor::TextSensor *state;
    std::string linked;  // the link the subscriptions are for
    std::vector<Listen> listens;
    bool link_sent{false};  // this board's own Link has gone out since the broker connected
    bool link_echoed{false};  // and has come back from the broker
    uint32_t link_sent_ms{0};  // when it first went out since the broker connected
    uint8_t mode{0};        // LED pattern, from the engine's end state
    bool led_on{false};
    uint32_t refused_until{0};
    std::string note, shown;  // a refused pairing, and the state text last published
    bool pending{false};      // a link heard on the Link topic, applied in loop()
    std::string pending_link;
  };
  // A subscribed topic: how many ends listen, and the last payload heard, so
  // an end that links to the same board again hears it without a new message.
  struct TopicUse {
    int count{0};
    bool has{false};
    std::string payload;
  };
  std::vector<EndBinding> ends_;
  std::map<std::string, TopicUse> end_topics_;
  bool ends_refresh_{false};
  std::vector<RemoteBoard> remote_boards_;
  std::vector<RemoteSensor> remote_sensors_;
  std::vector<RemoteMast> remote_masts_;
  std::vector<std::pair<std::string, text_sensor::TextSensor *>> jmri_topics_;

  void start_();
  void scan_();
  void apply_(const ::logic_core::ScanOut &out);
  void event_(const ::logic_core::Event &e);
  void button_(const std::string &name, bool pressed);
  void show_(MastBinding &m, const std::string &aspect);
  void remote_turnout_(const RemoteTurnout &t);
  void feed_sensor_(SensorBinding &s, bool occupied);
  bool want_logic_() const { return this->switch_ == nullptr || this->switch_->state; }
  void mqtt_setup_();
  void mqtt_publish_(const std::string &topic, const std::string &payload, bool retain = true);
  // Plant ends.
  EndBinding *find_end_(const std::string &name);
  std::string end_topic_(const std::string &board, const std::string &end, const std::string &rest) const {
    return this->topic_("track/end/" + board + "/" + end + rest);
  }
  void end_link_changed_(EndBinding &b, const std::string &link);
  void end_set_link_(EndBinding &b, const std::string &link);
  void end_listen_(EndBinding &b);
  void end_unlisten_(EndBinding &b);
  void end_heard_(const std::string &topic, const std::string &payload);
  void end_dispatch_(EndBinding &b, const Listen &l, const std::string &payload);
  void ends_refresh_state_();
  void ends_led_();
  std::string topic_(const std::string &rest) const { return this->prefix_ + rest; }

  const char *table_{nullptr};
  std::string board_;
  std::string prefix_{"trains/"};
  std::string version_;
  switch_::Switch *switch_{nullptr};
  switch_::Switch *auto_switch_{nullptr};
  bool auto_published_{false};
  std::string auto_light_published_;  // the Auto light state this board last published
  // The compiled table. The engine refers to it, so it lives here, in place.
  ::logic_core::Table table_data_;
  bool table_ok_{false};
  std::unique_ptr<::logic_core::Engine> engine_;
  std::vector<SensorBinding> sensors_;
  std::vector<MastBinding> masts_;
  std::vector<TurnoutBinding> turnouts_;
  std::vector<SwitchBinding> switches_;
  std::vector<LampBinding> lamps_;
  uint32_t flash_ms_{0};
  bool flash_on_{false};
  std::vector<RemoteTurnout> remote_turnouts_;
  bool broker_{false};
  bool switch_published_{false};
  std::string light_published_;  // the light state this board last published
  uint32_t boot_ms_{0};
  uint32_t last_scan_ms_{0};
  uint32_t scans_{0};
  uint32_t slowest_us_{0};
};

}  // namespace esphome::mr_logic
