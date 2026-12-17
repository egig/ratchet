import "@egig/ratchet";
using Ratchet;

@table("examples")
model Example {
  @maxLength(255) name: string;
}
