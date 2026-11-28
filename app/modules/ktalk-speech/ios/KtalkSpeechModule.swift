import ExpoModulesCore
import Foundation
import Speech

public class KtalkSpeechModule: Module {
  private var recognition: SFSpeechRecognitionTask?
  private var recognizer: SFSpeechRecognizer?
  private var current: Promise?
  private var timeout: DispatchWorkItem?
  private var requestID: UUID?

  public func definition() -> ModuleDefinition {
    Name("KtalkSpeech")

    AsyncFunction("requestPermission") { (promise: Promise) in
      SFSpeechRecognizer.requestAuthorization { status in
        promise.resolve(status == .authorized)
      }
    }.runOnQueue(.main)

    AsyncFunction("transcribe") { (uri: String, promise: Promise) in
      self.finish(nil)
      let locale = Locale(identifier: "en-US")
      guard SFSpeechRecognizer.authorizationStatus() == .authorized,
        let url = URL(string: uri), url.isFileURL,
        let recognizer = SFSpeechRecognizer(locale: locale),
        recognizer.supportsOnDeviceRecognition else {
        promise.resolve(nil)
        return
      }
      let request = SFSpeechURLRecognitionRequest(url: url)
      request.requiresOnDeviceRecognition = true
      request.shouldReportPartialResults = false
      let identifier = UUID()
      self.requestID = identifier
      self.recognizer = recognizer
      self.current = promise
      self.recognition = recognizer.recognitionTask(with: request) { [weak self] result, error in
        DispatchQueue.main.async {
          guard let self, self.requestID == identifier else { return }
          if let result, result.isFinal {
            self.finish(result.bestTranscription.formattedString)
          } else if error != nil {
            self.finish(nil)
          }
        }
      }
      let timeout = DispatchWorkItem { [weak self] in
        guard let self, self.requestID == identifier else { return }
        self.finish(nil)
      }
      self.timeout = timeout
      DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: timeout)
    }.runOnQueue(.main)

    AsyncFunction("cancel") { self.finish(nil) }.runOnQueue(.main)
  }

  private func finish(_ text: String?) {
    requestID = nil
    timeout?.cancel()
    timeout = nil
    recognition?.cancel()
    recognition = nil
    recognizer = nil
    let promise = current
    current = nil
    promise?.resolve(text)
  }
}
