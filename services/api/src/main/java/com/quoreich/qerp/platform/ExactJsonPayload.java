package com.quoreich.qerp.platform;

import java.util.LinkedHashMap;
import java.util.Map;
import tools.jackson.core.JsonParser;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.ValueDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;

/** Reads arbitrary JSON objects with exact decimal values, including in nested maps and lists. */
@JsonDeserialize(using = ExactJsonPayload.Reader.class)
public final class ExactJsonPayload extends LinkedHashMap<String, Object> {
  public static final class Reader extends ValueDeserializer<ExactJsonPayload> {
    private static final ObjectReader EXACT = new ObjectMapper()
        .readerFor(new TypeReference<Map<String, Object>>() {}).with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);

    @Override
    public ExactJsonPayload deserialize(JsonParser parser, DeserializationContext context) {
      ExactJsonPayload payload = new ExactJsonPayload();
      payload.putAll(EXACT.readValue(parser));
      return payload;
    }
  }
}
